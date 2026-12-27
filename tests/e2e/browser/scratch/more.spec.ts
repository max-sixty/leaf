import type { Browser, Page } from "playwright/test";
import { dispatchTouch, openDevtools } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import { BODIES, chart, marks, OUT, OWN, tipState } from "./play.ts";
test.use({ watchShifts: false });
const TAG = { tag: ["@firefox", "@webkit"] };
let bn = ""; test.beforeEach(({ browserName }) => { bn = browserName; });
const log = (k: string, v: unknown) => console.log(bn, k, JSON.stringify(v));
const show = async (page: Page, id: string, top = 300) => { const c = page.locator("#" + id); await c.evaluate((e, t) => scrollBy({ top: e.getBoundingClientRect().top - t, behavior: "instant" }), top); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(250); return c; };
const short = async (page: Page) => { const s = await tipState(page); return [s.tip?.slice(0, 2), s.sign, s.focus, s.box?.[3]]; };
const linePoint = (page: Page, id: string, at: number) => page.locator("#" + id).evaluate((el, f) => { const p = [...el.querySelectorAll<SVGPathElement>("[data-lf-plot=line] path")][0]!; const q = p.getPointAtLength(p.getTotalLength() * f).matrixTransform(p.getScreenCTM()!); return [q.x, q.y] as [number, number]; }, at);
const click = async (page: Page, x: number, y: number) => { await page.mouse.move(x - 2, y - 2); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(200); };

test("line journeys", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); await show(page, "line");
  let [x, y] = await linePoint(page, "line", 0.4);
  await click(page, x, y); log("line click", await short(page));
  // drift a few px and rest, as a hand does while reading
  await page.mouse.move(x + 4, y); await page.waitForTimeout(250); log("drift 4px", await short(page));
  await page.mouse.move(x + 9, y); await page.waitForTimeout(250); log("drift 9px", await short(page));
  await click(page, x, y); await page.mouse.move(x - 60, y + 50, { steps: 5 }); await page.waitForTimeout(250); log("rest far", await short(page));
  await page.keyboard.press("Escape"); await click(page, x, y);
  // following the rising line to the right and up, resting at each of 6 steps
  const seen: unknown[] = [];
  for (let i = 1; i <= 8; i++) { const [a, b] = await linePoint(page, "line", 0.4 + i * 0.012); await page.mouse.move(a, b); await page.waitForTimeout(180); const t = await tipState(page); seen.push(t.tip?.[1]); }
  log("follow the line", seen);
  // press, escape, arrow
  await page.keyboard.press("Escape"); await page.waitForTimeout(100); await page.mouse.move(5, 5); await click(page, x, y);
  const b = (await tipState(page)).box; if (b) { await page.mouse.move(b[0]! + 10, b[1]! + b[3]! - 5, { steps: 8 }); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); await page.waitForTimeout(300); log("slow press", await short(page)); }
  await page.keyboard.press("Escape"); await page.waitForTimeout(250); log("escape from box", await short(page)); await page.keyboard.press("ArrowRight"); await page.waitForTimeout(200); log("then arrow", await short(page));
  const b2 = (await tipState(page)).box;
  if (b2) { await page.mouse.move(b2[0]! + 20, b2[1]! + 20, { steps: 5 }); const sy = await page.evaluate(() => scrollY); await page.mouse.wheel(0, 120); await page.waitForTimeout(400); log("wheel over tip", [sy, await page.evaluate(() => scrollY), ...(await short(page))]); }
});
test("arrows under a resting pointer", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = await show(page, "bars"); const ms = await marks(c);
  await click(page, ms[0]!.x, ms[0]!.y); await page.waitForTimeout(150);
  await page.mouse.move(ms[1]!.x, ms[1]!.top - 30); await page.waitForTimeout(250); log("rest over next", await short(page));
  for (let i = 0; i < 4; i++) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(250); log("arrow " + i, await short(page)); }
});
test("click on an axis or gap just after moving", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = await show(page, "bars"); const ms = await marks(c);
  await click(page, ms[1]!.x, ms[1]!.y); const g = ms[2]!; await page.mouse.move(g.x, g.top - 40); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(40); log("gap+40", await short(page)); await page.waitForTimeout(250); log("gap+290", await short(page));
  await click(page, ms[1]!.x, ms[1]!.y); await page.mouse.move(g.x, g.top - 40); await page.keyboard.press("Escape"); await page.waitForTimeout(40); log("esc+40", await short(page)); await page.waitForTimeout(250); log("esc+290", await short(page));
});
const phone = async (browser: Browser, url: string) => { const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(bn === "firefox" ? {} : { isMobile: true }) }); await openPage(page, url); return page; };
test("phone", TAG, async ({ browser, serve }) => {
  const s = await serve(OWN); const page = await phone(browser, s.url);
  for (const id of ["bars", "line", "titled", "longname"]) {
    const c = await show(page, id); let p: [number, number];
    if (id === "line") p = await linePoint(page, id, 0.5); else { const ms = await marks(c); const m = ms[Math.floor(ms.length / 2)]!; p = [m.x, m.y]; }
    await page.touchscreen.tap(...p); await page.waitForTimeout(400); const t = await tipState(page); log("tap " + id, t);
    await page.screenshot({ path: `${OUT}/${bn}-phone-${id}.png` });
    if (t.box) { await page.touchscreen.tap(t.box[0]! + 14, t.box[1]! + t.box[3]! / 2); await page.waitForTimeout(400); log("tap tip " + id, await short(page)); }
  }
  await page.keyboard.press("ArrowRight"); await page.waitForTimeout(200); log("phone arrow", await short(page));
  await page.screenshot({ path: `${OUT}/${bn}-phone-arrow.png` });
  await page.close();
});
test("long names keep their height", TAG, async ({ page, serve }) => {
  const s = await serve(OWN); await openPage(page, s.url); const c = await show(page, "longname"); await c.focus(); await page.keyboard.press("Home"); const hs: unknown[] = []; for (let i = 0; i < 12; i++) { await page.waitForTimeout(60); const t = await tipState(page); hs.push([t.tip?.[0]?.length, t.box?.[2], t.box?.[3]]); if (i === 9) await page.screenshot({ path: `${OUT}/${bn}-long9.png` }); await page.keyboard.press("ArrowRight"); } log("heights", hs);
});
