import { readExample } from "../../harness/examples.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { openPage } from "../../harness/waits.ts";
import { OUT, tipState } from "./play.ts";
test.use({ watchShifts: false });
const TAG = { tag: ["@firefox", "@webkit"] };
const NAMES = ["alert-review", "edit-a-draft", "incident-report", "payment-retry", "heat-loss", "live-progress", "developer/feature-gallery"];
for (const name of NAMES)
  test(`example ${name.split("/").pop()}`, TAG, async ({ page, serve, browserName }) => {
    const ex = readExample(name) as any;
    const s = await serve(ex.html, { ...ex.options, ...(ex.captures && { captures: ex.captures }), ...(ex.data && { data: ex.data }) });
    await openPage(page, s.url);
    const ids = await page.evaluate(() => [...document.querySelectorAll("lf-chart")].map((e) => e.id));
    for (const id of ids) {
      const c = page.locator("#" + id);
      if (!(await c.isVisible())) { console.log(browserName, name, id, "hidden"); continue; }
      await c.evaluate((e) => scrollBy({ top: e.getBoundingClientRect().top - 300, behavior: "instant" }));
      await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(200);
      await page.keyboard.press("Escape");
      await c.focus(); await page.mouse.move(2, 2);
      // Walk every point by the keys: how many of the chart's other points do the figures cover, and does the box keep its height?
      const seen = new Map<string, { x: number; y: number; box: number[]; h: number; words: string }>();
      const read = () => c.evaluate((el) => { const d = el.querySelector(".lf-chart-at circle")!.getBoundingClientRect(); const t = el.querySelector(".lf-preview"); const b = t?.getBoundingClientRect(); return { x: d.x + d.width / 2, y: d.y + d.height / 2, box: b ? [b.x, b.y, b.right, b.bottom] : [], h: b?.height ?? 0, words: t?.querySelector(".lf-preview-face")?.textContent ?? "", sign: !!t?.querySelector(".lf-chart-comment") }; });
      let signs = 0;
      for (const down of [0, 1, 2]) {
        await page.keyboard.press("Home"); for (let d = 0; d < down; d++) { await page.keyboard.press("ArrowDown"); }
        let last = "";
        for (let i = 0; i < 80; i++) { await page.waitForTimeout(25); const r = await read(); if (r.words === last && i) break; last = r.words; if (r.sign) signs++; seen.set(r.words, r); await page.keyboard.press("ArrowRight"); if ((await read()).words === last) await page.keyboard.press("ArrowDown"); }
      }
      const pts = [...seen.values()];
      const covered = pts.map((p) => pts.filter((q) => q !== p && q.x > p.box[0]! && q.x < p.box[2]! && q.y > p.box[1]! && q.y < p.box[3]!).length);
      const xs = pts.map((p) => p.x).sort((a, b) => a - b); const gaps = xs.slice(1).map((x, i) => x - xs[i]!).filter((g) => g > 0.5).sort((a, b) => a - b);
      console.log(browserName, name, id, JSON.stringify({ points: pts.length, signs, medianGap: Math.round(gaps[Math.floor(gaps.length / 2)] ?? 0), meanCovered: +(covered.reduce((a, b) => a + b, 0) / pts.length).toFixed(1), maxCovered: Math.max(...covered), heights: [...new Set(pts.map((p) => Math.round(p.h)))] }));
      // Click a middle point, cross to its figures, press.
      const p = pts[Math.floor(pts.length / 2)]!;
      await page.keyboard.press("Escape");
      await page.mouse.move(p.x - 2, p.y + 3); await page.mouse.move(p.x, p.y + 2); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(150);
      const st = await tipState(page);
      await page.screenshot({ path: `${OUT}/${browserName}-ex-${id}.png` });
      if (st.sign) { const b = st.box as number[]; await page.mouse.move(b[0]! + b[2]! - 14, b[1]! + 12, { steps: 12 }); await page.waitForTimeout(250); const now = await tipState(page); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(350); const after = await tipState(page);
        console.log(browserName, name, id, "press", JSON.stringify([st.tip, now.tip?.join() === st.tip?.join(), after.focus])); await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); }
      else console.log(browserName, name, id, "NO SIGN", JSON.stringify(st));
    }
  });
