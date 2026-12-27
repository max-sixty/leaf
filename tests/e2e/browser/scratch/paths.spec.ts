import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { readExample } from "../../harness/examples.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { openPage } from "../../harness/waits.ts";
import { marks, OUT, OWN, tipState } from "./play.ts";
test.use({ watchShifts: false });
const TAG = { tag: ["@firefox", "@webkit"] };
let bn = ""; test.beforeEach(({ browserName }) => { bn = browserName; });
const log = (k: string, v: unknown) => console.log(bn, k, JSON.stringify(v));
test("slow diagonal crossings in a dense scatter", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = page.locator("#scatter"); await c.evaluate((e) => scrollBy({ top: e.getBoundingClientRect().top - 300, behavior: "instant" })); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(200);
  let ok = 0; const bad: unknown[] = []; const ms = await marks(c); const pick = ms.filter((_, i) => i % 8 === 0);
  for (const m of pick) {
    await page.keyboard.press("Escape"); await page.mouse.move(5, 5); await page.mouse.move(m.x - 1, m.y); await page.mouse.move(m.x, m.y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(60);
    const a = await tipState(page); const b = a.box as number[]; if (!b) { bad.push("none"); continue; }
    const [tx, ty] = [b[0]! + 4, b[1]! + 10]; const n = Math.ceil(Math.hypot(tx - m.x, ty - m.y) / 3);
    for (let i = 1; i <= n; i++) { await page.mouse.move(m.x + ((tx - m.x) * i) / n, m.y + ((ty - m.y) * i) / n); await page.waitForTimeout(12); }
    await page.waitForTimeout(150); const z = await tipState(page); if (z.tip?.join() === a.tip?.join() && z.sign) ok++; else bad.push([a.tip, z.tip]);
  }
  log("crossings kept", [ok, pick.length, bad]);
});
test("sweep along a chosen line without stopping", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = page.locator("#line"); await c.evaluate((e) => scrollBy({ top: e.getBoundingClientRect().top - 300, behavior: "instant" })); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(200);
  const pts = await c.evaluate((el) => { const p = el.querySelectorAll<SVGPathElement>("[data-lf-plot=line] path")[1]!; const L = p.getTotalLength(); return Array.from({ length: 60 }, (_, i) => { const q = p.getPointAtLength((L * i) / 59).matrixTransform(p.getScreenCTM()!); return [q.x, q.y] as const; }); });
  const out: unknown[] = [];
  for (const [from, to] of [[25, 38], [5, 15], [38, 26], [15, 5]] as const) {
    await page.keyboard.press("Escape"); await page.mouse.move(5, 5); const [x, y] = pts[from]!; await page.mouse.move(x - 1, y); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(150);
    const a = await tipState(page); const d = Math.sign(to - from); for (let i = from; i !== to; i += d) { const [px, py] = pts[i]!; const [qx, qy] = pts[i + d]!; for (let k = 1; k <= 4; k++) { await page.mouse.move(px + ((qx - px) * k) / 4, py + ((qy - py) * k) / 4); await page.waitForTimeout(12); } }
    await page.waitForTimeout(250); const z = await tipState(page); out.push([a.tip?.[1], "->", z.tip?.[1], z.sign]);
  }
  log("sweeps", out);
});
for (const name of ["incident-report", "live-progress"])
  test(`fresh click ${name}`, TAG, async ({ page, serve }) => {
    const ex = readExample(name) as any; const s = await serve(ex.html, { ...ex.options, ...(ex.captures && { captures: ex.captures }), ...(ex.data && { data: ex.data }) }); await openPage(page, s.url);
    const c = page.locator("lf-chart").first(); await c.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" })); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(500);
    const [x, y] = await c.evaluate((el) => { const p = [...el.querySelectorAll<SVGPathElement>("[data-lf-plot=line] path")].sort((a, b) => b.getTotalLength() - a.getTotalLength())[0]!; const q = p.getPointAtLength(p.getTotalLength() * 0.35).matrixTransform(p.getScreenCTM()!); return [q.x, q.y]; });
    await page.mouse.move(x! - 2, y!); await page.mouse.move(x!, y!); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(250); const a = await tipState(page); await page.screenshot({ path: `${OUT}/${bn}-fresh-${name}.png` });
    if (a.box) { await page.mouse.move(a.box[0]! + a.box[2]! - 14, a.box[1]! + 12, { steps: 10 }); await page.waitForTimeout(200); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(400); }
    log(`fresh ${name}`, [a.tip, a.sign, (await tipState(page)).focus]);
  });
test("exported", TAG, async ({ page }) => {
  fs.writeFileSync(`${OUT}/own.html`, OWN); 
  const out = execFileSync("uv", ["run", "leaf-dev", "preview", "--source", `${OUT}/own.html`, "--export"], { encoding: "utf8", cwd: process.cwd() }); const file = out.match(/\/\S+\.html/g)?.pop(); console.log(bn, "export file", file);
  await page.goto("file://" + file); const c = page.locator("#bars"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(400); const m = (await marks(c))[2]!; await page.mouse.move(m.x - 2, m.y); await page.mouse.move(m.x, m.y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(300); const t = await tipState(page); log("export click", t); });
