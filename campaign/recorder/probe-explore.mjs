// Repeats one act many times for each cause recorder-explore.mjs pointed to, and counts
// how often it happens. Same way to run: OUT --browser= [--only=REGEX]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
const open = async (name, size = { width: 1440, height: 900 }, roots = false, touch = false) => {
  const served = await serve.authored(name);
  const context = await browser.newContext({ viewport: size, timezoneId: "UTC", locale: "en-US", deviceScaleFactor: 2, hasTouch: touch });
  const page = await context.newPage();
  // Words in a closed shadow root can only be read if it opens.
  if (roots) await page.addInitScript(() => { const a = Element.prototype.attachShadow; Element.prototype.attachShadow = function (o) { return a.call(this, { ...o, mode: "open" }); }; });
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
      const seen = () => page.evaluate((s) => [!!document.querySelector(`${s} .lf-chart-at`)?.checkVisibility({ visibilityProperty: true, opacityProperty: true }), [...document.querySelectorAll(`${s} [class*=tip], [popover]:popover-open, .lf-tip`)].map((e) => e.textContent.trim().slice(0, 60)).join("|")], sel);
      await page.mouse.move(at[0] - 30, at[1] + 3); await page.mouse.move(at[0], at[1]); await wait(600);
      const over = await seen(); if (rows.length === 1) await shot(page, "chart-a-pointing", around(at));
      await page.mouse.down(); await wait(600);
      const held = await seen(); if (rows.length === 1) await shot(page, "chart-b-held", around(at));
      await page.mouse.up(); await wait(400);
      const after = await seen(); if (rows.length === 1) await shot(page, "chart-c-released", around(at));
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
PROBES.dots = (size) => dots(size);
PROBES.phonedots = () => dots({ width: 390, height: 844 });
async function dots(size) {
  const { page, close } = await open("essay-playback", size);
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
    if (i === 0 || i === 1) await shot(page, `dots-${size ? "phone-" : ""}${i}`);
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
      const after = await where();
            rows.push({ name, how, before, held, after, fault: how === "off" ? after === "nothing" : held !== before });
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
    for (const i of [0, 1]) await page.locator("lf-planet-explorer button[aria-pressed=false], lf-planet-explorer input[type=checkbox]").filter({ visible: true }).nth(i).click({ timeout: 4000 }).catch(() => {});
    await wait(500);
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

// Opening rust-sort and touching nothing: when the code's opening words leave the window.
PROBES.intro = async () => {
  const rows = [];
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) for (let k = 0; k < 2; k++) {
    const { page, close } = await open("rust-sort", size);
    await page.reload(); await page.waitForFunction(() => document.querySelector("main")?.checkVisibility()); const t0 = Date.now(); await wait(700);
    const top = () => page.evaluate(() => { const p = document.querySelector("lf-code").closest("lf-pane").querySelector("p"); return [p?.textContent.trim().slice(0, 50), Math.round(p?.getBoundingClientRect().y)]; });
    const first = await top(); if (!k && size.width === 1440) await shot(page, "intro-a-opened");
    let gone = null;
    while (Date.now() - t0 < 9000 && !gone) { const now = await top(); if (now[1] < 0) gone = [Date.now() - t0, now[1]]; await wait(50); }
    if (!k && size.width === 1440) await shot(page, "intro-b-gone");
    rows.push({ size: size.width, first, gone, fault: !!gone });
    await close();
  }
  return rows;
};

const ADDED = " The agent added this sentence while you were at work, and it is long enough to take the paragraph onto at least one more line than it had before.";
const lengthen = (served) => {
  const source = path.join(served.pageDir, "index.html"), html = readFileSync(source, "utf8"), body = html.indexOf("<main");
  const p = /<p[ >][^]*?<\/p>/.exec(html.slice(body)), cut = body + p.index + p[0].length - 4;
  return (on) => writeFileSync(source, on ? html.slice(0, cut) + ADDED + html.slice(cut) : html);
};
const landed = (page, on) => page.waitForFunction(([s, on]) => document.body.textContent.includes(s) === on, [ADDED.trim(), on], { timeout: 5000 }).then(() => true, () => false);

// A revision lengthens a sentence above the control a person has in hand: does it stay put?
PROBES.place = async () => {
  const rows = [];
  for (const [name, sel] of [["timeline-clock", ".lf-timeline-next"], ["lost-update", ".lf-timeline-next"], ["essay-playback", "#playback-play"], ["heat-loss", ".lf-pick[role=checkbox]"], ["file-tree", "lf-diff summary"], ["worktree-diffs", "summary.lf-worktree-summary"]]) {
    for (const how of ["pointer", "pressed", "key focus", "key held"]) {
      const { page, served, close } = await open(name);
      const revise = lengthen(served), c = page.locator(sel).filter({ visible: true }).first();
      const at = await mid(c);
      if (how.startsWith("key")) await c.focus(); else await page.mouse.move(at[0], at[1]);
      if (how === "pressed") await page.mouse.down();
      if (how === "key held") await page.keyboard.down("Space");
      await wait(300);
      const was = await c.boundingBox(), s0 = await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight]);
      revise(true); const shown = await landed(page, true); await wait(400);
      const now = await c.boundingBox(), s1 = await page.evaluate(() => scrollY);
      if (how === "pressed") await page.mouse.up();
      if (how === "key held") await page.keyboard.up("Space");
      rows.push({ name, how, shown, by: Math.round(now.y - was.y), scroll: [...s0, s1], fault: Math.abs(now.y - was.y) > 2 });
      await close();
    }
  }
  return rows;
};

// Words typed into "Something else" while a reply and then a revision land between them.
PROBES.typing = async () => {
  const rows = [];
  for (const name of ["heat-loss", "orders-store", "incident-report"]) {
    const { page, served, close } = await open(name, undefined, true);
    const revise = lengthen(served), box = page.locator(".lf-options-write").filter({ visible: true }).first();
    const q = await served.postEvent({ kind: "comment", revision: 1, text: "Is this still right?" });
    const at = await mid(box); await page.mouse.click(at[0], at[1]); await wait(300);
    await page.keyboard.type("one"); await served.postReply({ responds: q.id, thread: q.id }, "Yes.", { identity: { agent: "Claude", session: "recorder" } }); await wait(500);
    await page.keyboard.type("two"); revise(true); const shown = await landed(page, true).catch(() => false);
    await page.keyboard.type("six"); await wait(300);
    const words = await page.evaluate(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a?.textContent ?? ""; });
    rows.push({ name, shownWhileTyping: shown, words, fault: !words.includes("onetwosix") });
    await shot(page, `typing-${name}`); await close();
  }
  return rows;
};

// A draft's Edit pressed twice, as a person does who double-clicks: does the second press land on Discard?
PROBES.edit = async () => {
  const rows = [];
  for (const gap of [150, 300, 450]) for (const kept of [false]) {
    const { page, close } = await open("prose-diff", undefined, true);
    const draft = page.locator("lf-draft").first();
    await draft.scrollIntoViewIfNeeded();
    const edit = draft.locator(".lf-draft-tools button").filter({ visible: true }).first();
    await draft.hover(); await wait(400);
    const words = () => draft.evaluate((d) => (d.querySelector("leaf-text")?.shadowRoot?.querySelector(".cm-content") ?? d.querySelector(".lf-draft-body"))?.textContent);
    const label = () => draft.locator(".lf-draft-tools button").evaluateAll((bs) => bs.filter((b) => b.checkVisibility()).map((b) => b.getAttribute("aria-label") ?? b.textContent));
    if (kept) { // words an undo took back wait for Resume writing
      const at = await mid(edit); await page.mouse.click(at[0], at[1]); await wait(400);
      await page.keyboard.press("End"); await page.keyboard.type(" KEPT"); await page.keyboard.press("Escape"); await wait(900);
      await page.keyboard.press("Control+z"); await wait(900); await page.mouse.move(at[0] - 200, at[1] + 20); await wait(300); await draft.hover(); await wait(400);
    }
    const rest = await label(), at = await mid(edit);
    await page.mouse.move(at[0], at[1]); await wait(300);
    await page.mouse.down(); await wait(60); await page.mouse.up(); await wait(100);
    const opened = [await label(), (await words())?.includes("KEPT")];
    await wait(gap - 100);
    // The browser counts a person's second press as the second of a double click, which Leaf reads.
    await page.mouse.down({ clickCount: 2 }); await wait(60); await page.mouse.up({ clickCount: 2 }); await wait(600);
    const end = [await label(), await draft.evaluate((d) => Boolean(d.querySelector("leaf-text"))), (await words())?.includes("KEPT")];
    rows.push({ gap, kept, rest, opened, end, fault: !end[1] });
    await close();
  }
  return rows;
};

// On a phone, a revision that lengthens a sentence above the control just tapped, or only in view.
PROBES.phoneplace = async () => {
  const rows = [];
  for (const [name, sel] of [["orders-store", "button.mark"], ["lost-update", ".lf-timeline-next"], ["review-a-fix", ".lf-trace-next"], ["heat-loss", ".lf-pick[role=checkbox]"]]) for (const how of ["in view", "tapped"]) {
    const { page, served, close } = await open(name, { width: 390, height: 844 });
    const revise = lengthen(served), c = page.locator(sel).filter({ visible: true }).first();
    const at = await mid(c);
    if (how === "tapped") { await page.mouse.click(at[0], at[1]); await wait(600); }
    const state = () => page.evaluate(() => [Math.round(scrollY), document.documentElement.scrollHeight - innerHeight]);
    const was = await c.boundingBox(), s0 = await state();
    revise(true); const shown = await landed(page, true); await wait(500);
    const now = await c.boundingBox();
    rows.push({ name, how, shown, by: Math.round(now.y - was.y), scroll: [s0, await state()], fault: Math.abs(now.y - was.y) > 2 });
    await close();
  }
  return rows;
};

// After the reader steps the film, the code follows it (the behavior a repair of `intro` must keep).
PROBES.stepped = async () => {
  const { page, close } = await open("rust-sort"), rows = [];
  const at = await mid(page.locator("#sort-film .sort-play").first());
  const top = () => page.evaluate(() => { let s = document.querySelector("lf-code pre") ?? document.querySelector("lf-code"); while (s && !(s.scrollHeight > s.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement ?? s.getRootNode().host; return s.scrollTop; });
  await page.mouse.click(at[0], at[1]); await wait(300);
  if (/Play/.test(await page.locator("#sort-film .sort-play").first().textContent())) await page.mouse.click(at[0], at[1]);
  const was = await top(); await wait(6000); const now = await top();
  rows.push({ was, now, fault: now === 0 });
  await close(); return rows;
};

// Hiding a code block's notes: does the button stay under the finger that pressed it?
PROBES.notes = async () => {
  const rows = [];
  for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) for (const name of ["payment-retry", "pr-walkthrough"]) {
    const { page, load, close } = await open(name, size, false, size.width < 500);
    const sel = ".lf-code-notes-toggle", n = Math.min(3, await page.locator(sel).count());
    for (let i = 0; i < n; i++) {
      await load();
      const c = page.locator(sel).nth(i);
      if (!(await c.isVisible())) { await c.evaluate((e) => { for (let d = e; (d = d.parentElement?.closest("details")); ) d.open = true; }).catch(() => {}); }
      if (!(await c.isVisible())) { rows.push({ name, width: size.width, i, none: true }); continue; }
      const at = await mid(c);
      if (size.width > 400) { await page.mouse.move(at[0], at[1]); await wait(300); }
      const was = await c.boundingBox(), y0 = await page.evaluate(() => scrollY);
      if (!rows.length) await shot(page, "notes-a");
      await (size.width < 500 ? page.touchscreen.tap(at[0], at[1]) : page.mouse.click(at[0], at[1])); await wait(700);
      const now = await c.boundingBox();
      if (!rows.length) await shot(page, "notes-b");
      rows.push({ name, width: size.width, i, by: now && Math.round(now.y - was.y), scrolled: (await page.evaluate(() => scrollY)) - y0, fault: Math.abs((now?.y ?? 1e4) - was.y) > 2 });
    }
    await close();
  }
  return rows;
};

// The sort film on a phone: its slider under the finger as the sentence above it changes length.
PROBES.scrub = async () => {
  const { page, load, close } = await open("rust-sort", { width: 390, height: 844 }), rows = [];
  for (let k = 0; k < 3; k++) {
    await load();
    const c = page.locator("#sort-film .sort-scrub"), at = await mid(c), b = await c.boundingBox(), ys = [];
    await page.mouse.move(b.x + 8, at[1]); await page.mouse.down();
    for (let i = 1; i <= 12; i++) { await page.mouse.move(b.x + 8 + ((b.width - 16) * i) / 12, at[1]); await wait(120); ys.push(Math.round((await c.boundingBox()).y - b.y)); }
    await page.mouse.up();
    rows.push({ ys, fault: ys.some((y) => Math.abs(y) > 2) });
  }
  await close(); return rows;
};

// Picking a day on low-water's strip: where does the picked day go, and what does a double click pick?
PROBES.strip = async () => {
  const { page, load, close } = await open("low-water"), rows = [];
  const flags = () => page.evaluate(() => { const w = []; const go = (r) => { for (const e of r.querySelectorAll("*")) { if (e.matches("button.flag")) { const b = e.getBoundingClientRect(); w.push([e.innerText.replace(/\s+/g, " "), Math.round(b.x), Math.round(b.width), Math.round(b.y), Math.round(b.height)]); } if (e.shadowRoot) go(e.shadowRoot); } }; go(document); return w.filter((f) => f[1] >= 0 && f[1] + f[2] <= 1440); });
  const picked = () => page.evaluate(() => [...document.querySelectorAll("#shore h1, #shore h2")].map((e) => e.innerText)[0] ?? "");
  const n = (await flags()).length;
  for (const clicks of [1, 2]) for (let i = 0; i < n; i++) {
    await load();
    const f = (await flags())[i], x = f[1] + f[2] / 2, y = f[3] + f[4] / 2;
    if (!rows.length) await shot(page, "strip-a");
    if (clicks === 1) await page.mouse.click(x, y); else await page.mouse.dblclick(x, y, { delay: 60 });
    await wait(900);
    if (!rows.length) await shot(page, "strip-b");
    const after = await flags(), now = after.find((a) => a[0] === f[0]), under = after.find((a) => a[1] <= x && a[1] + a[2] >= x);
    rows.push({ clicks, flag: f[0], head: await picked(), by: now ? Math.round(now[1] + now[2] / 2 - x) : null, under: under?.[0] ?? null, fault: clicks === 1 ? under?.[0] !== f[0] : !(await picked()).includes(f[0].split(" ")[1]) });
  }
  await close(); return rows;
};

for (const [name, run] of Object.entries(PROBES)) {
  if (!ONLY.test(name)) continue;
  let rows; try { rows = await run(); } catch (e) { rows = [{ error: String(e.stack ?? e).slice(0, 400) }]; }
  writeFileSync(path.join(OUT, `probe-${name}.${ENGINE}.json`), JSON.stringify({ probe: name, engine: ENGINE, rows }));
  console.log(ENGINE, name, `${rows.filter((r) => r.fault).length} of ${rows.length}`, JSON.stringify(rows).slice(0, 1500));
}
await browser.close(); await serve.stopAll(); host.dispose(); session.cleanup(); process.exit(0);
