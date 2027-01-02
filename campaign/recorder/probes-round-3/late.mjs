// Press an ⓘ, go on to another option before its picture is drawn, and say whether the picture then opens.
import { writeFileSync, mkdirSync } from "node:fs";
const { POUT, PNAME } = process.env;
export async function run(page) {
  mkdirSync(POUT, { recursive: true });
  await page.waitForTimeout(1500);
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const out = [];
  const shown = () => page.evaluate(() => { const p = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]"); return Boolean(p && getComputedStyle(p).visibility === "visible" && p.getBoundingClientRect().width > 4); });
  const I = page.locator("fieldset:has(> label) > .lf-playground-info");
  const n = Math.min(4, await I.count());
  const press = async (x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  for (let i = 0; i < n; i++) for (const gap of [null, 60, 300]) {
    await page.keyboard.press("Escape"); await page.mouse.move(3, 3); await page.waitForTimeout(700);
    await I.nth(i).scrollIntoViewIfNeeded();
    const spots = await I.nth(i).evaluate((e) => { const r = e.getBoundingClientRect(), o = [...document.querySelectorAll("lf-playground form label:has(> input[type=radio])")].filter((l) => !e.parentElement.contains(l) && l.checkVisibility()).map((l) => l.getBoundingClientRect()).find((q) => q.top > 60 && q.bottom < innerHeight - 190 && document.elementFromPoint(q.left + 20, q.top + q.height / 2)?.closest("label")); return { a: [r.left + r.width / 2, r.top + r.height / 2], b: o && [o.left + 20, o.top + o.height / 2] }; });
    if (!spots.b) continue;
    const t0 = Date.now();
    await press(...spots.a);
    if (gap === null) { let ms = null; while (Date.now() - t0 < 4000) { if (await shown()) { ms = Date.now() - t0; break; } await page.waitForTimeout(20); } out.push({ i, opens: ms }); continue; }
    await page.waitForTimeout(gap);
    const before = await shown();
    await press(...spots.b);
    const t1 = Date.now(); let late = null;
    while (Date.now() - t1 < 2500) { if (await shown()) { late = Date.now() - t1; if (late > 120) break; } await page.waitForTimeout(25); }
    const stays = late !== null && late > 120 ? (await page.waitForTimeout(1500), await shown()) : false;
    if (stays && !before) await page.screenshot({ path: `${POUT}/${PNAME}.${touch ? "touch" : "mouse"}.${i}.${gap}.png` });
    out.push({ i, gap, openBefore: before, lateAfter: late, stays });
  }
  writeFileSync(`${POUT}/${PNAME}.json`, JSON.stringify(out));
  return { opens: out.filter((o) => "opens" in o).map((o) => o.opens), late: out.filter((o) => o.stays && !o.openBefore).length, of: out.filter((o) => o.gap && !o.openBefore).length };
}
