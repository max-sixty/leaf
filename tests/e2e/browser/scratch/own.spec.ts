import { expect, test } from "../../harness/fixtures.ts";
import { openPage } from "../../harness/waits.ts";
import { BODIES, marks, OUT, OWN, tipState } from "./play.ts";
test.use({ watchShifts: false });
for (const id of Object.keys(BODIES))
  test(`own ${id}`, { tag: ["@firefox", "@webkit"] }, async ({ page, serve, browserName }) => {
    const served = await serve(OWN);
    await openPage(page, served.url);
    const c = page.locator("#" + id);
    await c.scrollIntoViewIfNeeded();
    await expect(c.locator("svg[role=img]")).toBeVisible();
    await c.evaluate((e) => scrollBy(0, e.getBoundingClientRect().top - 300));
    await page.waitForTimeout(300);
    const log = (k: string, v: unknown) => console.log(browserName, id, k, JSON.stringify(v));
    const ms = await marks(c);
    const svg = (await c.locator("svg[role=img]").boundingBox())!;
    const p = ms.length ? ms[Math.floor(ms.length / 2)]! : { x: svg.x + svg.width / 2, y: svg.y + svg.height * 0.4 };
    await page.mouse.move(p.x - 3, p.y - 3); await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(150);
    log("hover", await tipState(page));
    await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(200);
    const s = await tipState(page); log("click", s);
    await page.screenshot({ path: `${OUT}/${browserName}-${id}-click.png` });
    if (s.box) {
      const [bx, by, bw, bh] = s.box as [number, number, number, number];
      await page.mouse.move(bx + bw * 0.25, by + bh - 6, { steps: 15 }); await page.waitForTimeout(400);
      log("onto tip", await tipState(page));
      await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(500);
      log("press", await tipState(page));
      await page.keyboard.type("why?");
      await page.screenshot({ path: `${OUT}/${browserName}-${id}-press.png` });
      await page.keyboard.press("Enter"); await page.waitForTimeout(800);
      log("sent", (await served.readEvents()).filter((e) => e.kind === "comment").map((e) => [e["anchor"], e["text"]]));
    }
    await page.keyboard.press("Escape");
    await c.focus(); 
    const hs: unknown[] = [];
    for (let i = 0; i < 6; i++) { await page.keyboard.press("ArrowRight"); await page.waitForTimeout(120); const t = await tipState(page); hs.push([t.tip?.[0], t.sign, t.box]); }
    log("keys", hs);
  });
