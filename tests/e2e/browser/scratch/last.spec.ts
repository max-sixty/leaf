import fs from "node:fs";
import { expect, test } from "../../harness/fixtures.ts";
import { openPage } from "../../harness/waits.ts";
import { BODIES, chart, marks, OUT, OWN, tipState } from "./play.ts";
import { leafPage } from "../../harness/serve.ts";
test.use({ watchShifts: false });
const TAG = { tag: ["@firefox", "@webkit"] };
let bn = ""; test.beforeEach(({ browserName }) => { bn = browserName; });
const log = (k: string, v: unknown) => console.log(bn, k, JSON.stringify(v));
test("export", TAG, async ({ page }) => {
  const dir = process.cwd() + "/.tmp/exports"; const run = fs.readdirSync(dir).filter((d) => d.startsWith("run-")).sort().pop();
  await page.goto(`file://${dir}/${run}/example-own.html`); const c = page.locator("#bars"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(1500);
  const m = (await marks(c))[2]!; await page.mouse.move(m.x - 2, m.y); await page.mouse.move(m.x, m.y); await page.waitForTimeout(200); log("export hover", await tipState(page)); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(300); log("export click", await tipState(page));
  await page.keyboard.press("ArrowRight"); await page.waitForTimeout(300); log("export arrow", await tipState(page));
});
test("closeup", TAG, async ({ browser, serve }) => {
  const s = await serve(OWN);
  for (const scheme of ["light", "dark"] as const) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme }); await openPage(page, s.url); const c = page.locator("#bars"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(300);
    const m = (await marks(c))[2]!; await page.mouse.move(m.x - 2, m.y); await page.mouse.move(m.x, m.y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(200); const b = (await tipState(page)).box!;
    await page.mouse.move(b[0]! + 10, b[1]! + 35, { steps: 6 }); await page.waitForTimeout(150);
    log("cursor", await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x!, y!)!; return [e.className, getComputedStyle(e).cursor]; }, [b[0]! + 10, b[1]! + 35]));
    // which part of the figures takes the press
    log("covered by press", await page.evaluate(([x, y, w, h]) => { let hit = 0, n = 0; const miss = new Set(); for (let i = 1; i < 12; i++) for (let j = 1; j < 10; j++) { n++; const e = document.elementFromPoint(x! + (w! * i) / 12, y! + (h! * j) / 10)!; if (e.closest(".lf-chart-comment")) hit++; else miss.add(e.className); } return [hit, n, [...miss]]; }, b));
    await page.screenshot({ path: `${OUT}/${bn}-close-${scheme}.png`, clip: { x: b[0]! - 60, y: b[1]! - 20, width: 220, height: 110 } }); await page.close();
  }
});
test("arrow right after the pointer moved", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = page.locator("#bars"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(300); const ms = await marks(c); const out: unknown[] = [];
  for (const wait of [0, 40, 80]) { await page.keyboard.press("Escape"); await page.mouse.move(5, 5); await page.mouse.move(ms[3]!.x, ms[3]!.y); await page.mouse.move(ms[3]!.x, ms[3]!.y + 1); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(200);
    await page.mouse.move(ms[0]!.x, ms[0]!.y); if (wait) await page.waitForTimeout(wait); await page.keyboard.press("ArrowRight"); const seen: unknown[] = []; for (const w of [15, 200]) { await page.waitForTimeout(w); seen.push((await tipState(page)).tip?.[1]); } out.push([wait, ...seen]); }
  log("Thu chosen, pointer to Mon, arrow", out);
});
test("title whose first line is blank", TAG, async ({ page, serve }) => {
  const s = await serve(leafPage("b", '<h1 id="t">B</h1>' + chart("blank", BODIES.titled.replace('d.day+" deploys, the whole region\\n"', '"\\n"')))); await openPage(page, s.url); const c = page.locator("#blank"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(300); const m = (await marks(c))[1]!; await page.mouse.move(m.x - 2, m.y); await page.mouse.move(m.x, m.y); await page.waitForTimeout(150); const h = (await tipState(page)).box; await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(150); log("blank first line", [h, (await tipState(page)).box]);
});
