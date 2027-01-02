// Repeats one act many times for each cause recorder-explore.mjs pointed to, and counts
// how often it happens. Same way to run: OUT --browser= [--only=REGEX]
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const LEAF = process.env.LEAF ?? process.cwd();
const args = process.argv.slice(2);
const opt = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const OUT = args.find((a) => !a.startsWith("--"));
const ENGINE = opt("browser", "chromium"), ONLY = new RegExp(opt("only", "."));
mkdirSync(OUT, { recursive: true });
const H = path.join(LEAF, "tests/e2e/harness");
const { createIsolatedSession, FIREFOX_PREFS, LINUX_FONTCONFIG } = await import(`${H}/session.ts`);
const { startLeafHost } = await import(`${H}/leaf-host.ts`);
const { createPageTemplateCache, createServeFixture } = await import(`${H}/serve.ts`);
const pw = await import(path.join(LEAF, "node_modules/playwright-core/index.js"));
const session = createIsolatedSession();
const host = startLeafHost(session.env);
const serve = createServeFixture(session.dir, session.env, createPageTemplateCache(host, session), host);
const browser = await pw[ENGINE].launch({ env: { ...process.env, FONTCONFIG_FILE: LINUX_FONTCONFIG }, ...(ENGINE === "firefox" && { firefoxUserPrefs: FIREFOX_PREFS }) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const open = async (name, size = { width: 1440, height: 900 }) => {
  const served = await serve.authored(name);
  const context = await browser.newContext({ viewport: size, timezoneId: "UTC", locale: "en-US", deviceScaleFactor: 2 });
  const page = await context.newPage();
  const load = async () => { await page.goto(served.baseUrl); await page.waitForFunction(() => document.querySelector("main")?.checkVisibility() && document.fonts.status === "loaded"); await wait(900); };
  await load();
  return { page, load, served, close: () => context.close() };
};
const mid = async (loc) => { await loc.scrollIntoViewIfNeeded(); await wait(150); const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b]; };
const shot = (page, name, clip) => page.screenshot({ path: path.join(OUT, `${name}.${ENGINE}.png`), ...(clip && { clip }) });
const around = ([x, y], w = 620, h = 360) => ({ x: Math.max(0, Math.min(1440 - w, x - w / 2)), y: Math.max(0, Math.min(900 - h, y - h / 2)), width: w, height: h });
const PROBES = {};

// A chart's figures leave while the button is down and come back as it goes up.
PROBES.chart = async () => {
  const rows = [];
  for (const [name, sel] of [["heat-loss", "#heat-elements"], ["heat-loss", "#heat-response"], ["incident-report", "lf-chart"]]) {
    const { page, close } = await open(name);
    const marks = page.locator(`${sel} svg g > rect, ${sel} svg g > circle`).filter({ visible: true });
    const n = await marks.count();
    for (const i of [0, Math.floor(n / 2), n - 1].filter((v, i, a) => v >= 0 && a.indexOf(v) === i)) {
      const at = await mid(marks.nth(i));
      const seen = () => page.evaluate((s) => [!!document.querySelector(`${s} .lf-chart-at`), [...document.querySelectorAll(`${s} [class*=tip], [popover]:popover-open, .lf-tip`)].map((e) => e.textContent.trim().slice(0, 60)).join("|")], sel);
      await page.mouse.move(at[0] - 30, at[1] + 3); await page.mouse.move(at[0], at[1]); await wait(600);
      const over = await seen(); if (!rows.length) await shot(page, "chart-a-pointing", around(at));
      await page.mouse.down(); await wait(600);
      const held = await seen(); if (!rows.length) await shot(page, "chart-b-held", around(at));
      await page.mouse.up(); await wait(400);
      const after = await seen(); if (!rows.length) await shot(page, "chart-c-released", around(at));
      rows.push({ name, sel, i, over, held, after, fault: over[0] && !held[0] });
      await page.mouse.move(5, 5); await page.keyboard.press("Escape"); await wait(200);
    }
    await close();
  }
  return rows;
};

// The code the film follows scrolls under a press, a drag or a resting pointer.
PROBES.follow = async () => {
  const rows = [];
  const { page, load, close } = await open("rust-sort");
  for (const how of ["hover", "hover", "hold", "hold", "drag", "drag"]) {
    await load();
    await page.evaluate(() => document.querySelector("#sort-film")?.scrollIntoView({ block: "center" }));
    const code = page.locator("lf-code pre").first();
    const box = await page.evaluate(() => { const p = [...document.querySelectorAll("lf-code")].map((c) => c.shadowRoot?.querySelector("pre") ?? c.querySelector("pre"))[0]; let s = p; while (s && !(s.scrollHeight > s.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement ?? s.getRootNode().host; window.__s = s; const r = s.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, s.tagName, s.className]; });
    const at = [box[0] + 160, box[1] + box[3] * 0.55];
    await page.mouse.move(at[0] - 20, at[1]); await page.mouse.move(at[0], at[1]);
    if (how !== "hover") await page.mouse.down();
    const jumps = []; let last = await page.evaluate(() => window.__s.scrollTop);
    const t0 = Date.now(); let n = 0;
    while (Date.now() - t0 < 5000) {
      if (how === "drag" && n < 8) await page.mouse.move(at[0] + 15 * ++n, at[1] + 4 * n);
      await wait(60);
      const now = await page.evaluate(() => window.__s.scrollTop);
      if (Math.abs(now - last) > 2) jumps.push([Date.now() - t0, Math.round(now - last)]);
      last = now;
    }
    const sel = await page.evaluate(() => getSelection().toString().length);
    if (how !== "hover") await page.mouse.up();
    const moved = jumps.reduce((a, j) => a + Math.abs(j[1]), 0);
    rows.push({ how, moved, steps: jumps.length, first: jumps[0], selected: sel, box, fault: moved > 2 });
  }
  await close();
  return rows;
};

// A question's circles become digits while something else inside it is pressed.
PROBES.digits = async () => {
  const rows = [];
  for (const [name, q] of [["heat-loss", ".lf-group-comment"], ["incident-report", ".lf-group-comment"], ["orders-store", "lf-option a.cite, lf-group a.cite"]]) {
    const { page, load, close } = await open(name);
    for (let k = 0; k < 2; k++) {
      await load();
      const loc = page.locator(q).filter({ visible: true }).first();
      if (!(await loc.count())) { rows.push({ name, none: true }); continue; }
      const at = await mid(loc);
      const digits = () => page.evaluate(() => [...document.querySelectorAll("lf-option > .lf-key-badge:not([hidden])")].length);
      await page.mouse.move(at[0] - 15, at[1]); await page.mouse.move(at[0], at[1]); await wait(500);
      const clip = around([at[0] - 200, at[1] + 90], 760, 360);
      const before = await digits(); if (!k) await shot(page, `digits-${name}-a-before`, clip);
      await page.mouse.down(); await wait(650);
      const held = await digits(); if (!k) await shot(page, `digits-${name}-b-held`, clip);
      await page.mouse.up(); await wait(700);
      const after = await digits(); if (!k) await shot(page, `digits-${name}-c-after`, clip);
      rows.push({ name, before, held, after, fault: held !== before });
    }
    await close();
  }
  return rows;
};

// Every step of the essay's playback, and how far the row of dots moves.
PROBES.dots = async () => {
  const { page, close } = await open("essay-playback");
  const rows = [];
  const dots = page.locator("#playback circle.pick, #playback .pick");
  const n = await dots.count();
  const top = () => page.evaluate(() => { const r = (s) => document.querySelector(s)?.getBoundingClientRect(); return { over: r("#playback-over").height, frame: r("#playback-frame")?.height, dot: document.querySelector("#playback .pick").getBoundingClientRect().y + scrollY }; });
  await page.locator("#playback-play").click().catch(() => {}); await page.locator("#playback-play").click().catch(() => {});
  let was = await top();
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 24))) {
    const at = await mid(dots.nth(i));
    await page.mouse.move(at[0], at[1]); await page.mouse.down(); await wait(80); await page.mouse.up(); await wait(450);
    const now = await top();
    const hit = await page.evaluate(([x, y, i]) => document.elementFromPoint(x, y) === document.querySelectorAll("#playback circle.pick, #playback .pick")[i], [at[0], at[1], i]);
    rows.push({ i, by: now.dot - was.dot, over: now.over, frame: now.frame, hit, fault: Math.abs(now.dot - was.dot) > 1 });
    was = now;
  }
  await close();
  return rows;
};

// Pressing "Something else"'s circle while its field has the keyboard, and letting go elsewhere.
PROBES.circle = async () => {
  const rows = [];
  for (const name of ["heat-loss", "incident-report", "orders-store"]) {
    const { page, load, close } = await open(name);
    for (const how of ["on", "off"]) for (let k = 0; k < 2; k++) {
      await load();
      const c = page.locator(".lf-options-write").filter({ visible: true }).first();
      await c.scrollIntoViewIfNeeded(); await wait(200);
      const b = await c.boundingBox();
      const at = [b.x + 20, b.y + b.height / 2];
      const where = () => page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a === document.body ? "nothing" : `${a.tagName.toLowerCase()}.${String(a.className).split(" ")[0]}`; });
      await page.mouse.click(...at); await wait(500); await page.mouse.move(at[0] + 3, at[1]); await wait(800);
      const before = await where(); await page.mouse.down(); await wait(650); const held = await where();
      const clip = around([at[0] + 280, at[1]], 660, 200);
      if (!k) await shot(page, `circle-${how}-held-${name}`, clip);
      if (how === "off") await page.mouse.move(at[0] + 260, at[1] - 300);
      await page.mouse.up(); await wait(500);
      const after = await where(); await page.keyboard.type("warm"); await wait(300);
      const words = await page.evaluate(() => { const f = (r) => [...r.querySelectorAll("*")].map((e) => (e.matches(".cm-content") ? e.textContent : "") + (e.shadowRoot ? f(e.shadowRoot) : "")).join(""); return f(document.querySelector(".lf-options-write")); });
      rows.push({ name, how, before, held, after, words, fault: how === "off" ? after === "nothing" : held !== before });
    }
    await close();
  }
  return rows;
};

// A control that its own press takes away: what has the keyboard, and where Tab goes.
PROBES.gone = async () => {
  const rows = [];
  const who = (page) => page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a === document.body ? "nothing" : `${a.tagName.toLowerCase()} ${(a.getAttribute("aria-label") ?? a.textContent).trim().slice(0, 50)}`; });
  for (let k = 0; k < 3; k++) {
    const { page, close } = await open("data-explorer");
    for (const sel of [".chip", ".clear"]) {
      const c = page.locator(sel).filter({ visible: true }).first();
      if (!(await c.count())) { rows.push({ sel, none: true }); continue; }
      await c.focus(); const before = await who(page); await page.keyboard.press("Enter"); await wait(500);
      const after = await who(page); await page.keyboard.press("Tab"); await wait(150);
      rows.push({ sel, before, after, tab: await who(page), fault: after === "nothing" });
    }
    await close();
  }
  for (let k = 0; k < 2; k++) {
    const { page, close } = await open("low-water");
    const c = page.locator("button.over").filter({ visible: true }).first();
    if (await c.count()) {
      await c.scrollIntoViewIfNeeded(); await c.focus(); const before = await who(page); await page.keyboard.press("Enter"); await wait(900);
      const after = await who(page); await page.keyboard.press("Tab"); await wait(150);
      rows.push({ sel: "button.over", before, after, tab: await who(page), fault: after === "nothing" });
    } else rows.push({ sel: "button.over", none: true });
    await close();
  }
  return rows;
};

for (const [name, run] of Object.entries(PROBES)) {
  if (!ONLY.test(name)) continue;
  let rows; try { rows = await run(); } catch (e) { rows = [{ error: String(e.stack ?? e).slice(0, 400) }]; }
  writeFileSync(path.join(OUT, `probe-${name}.${ENGINE}.json`), JSON.stringify({ probe: name, engine: ENGINE, rows }));
  console.log(ENGINE, name, `${rows.filter((r) => r.fault).length} of ${rows.length}`, JSON.stringify(rows).slice(0, 1500));
}
await browser.close(); await serve.stopAll(); host.dispose(); session.cleanup(); process.exit(0);
