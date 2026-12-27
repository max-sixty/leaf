import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import { BODIES, chart, marks, OUT, tipState } from "./play.ts";
test.use({ watchShifts: false });
for (const how of ["c", "press", "key-press", "margin box"]) for (const width of [1200, 800])
  test(`commented point ${how} ${width}`, { tag: ["@firefox", "@webkit"] }, async ({ page, serve, browserName }) => {
    await page.setViewportSize({ width, height: 900 });
    const s = await serve(leafPage("w", '<h1 id="t">W</h1>' + chart("bars", BODIES.bars)), { events: [{ kind: "comment", id: "c1", author: "user", revision: 1, text: "Why Wed?", anchor: { element: "bars", part: "point:0;y1=0;y2=7;x=Wed" } }] });
    await openPage(page, s.url); const c = page.locator("#bars"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(300);
    const m = (await marks(c))[2]!; await page.mouse.move(m.x - 2, m.y); await page.mouse.move(m.x, m.y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(600);
    if (how === "c") await page.keyboard.press("c");
    else if (how === "margin box") { const f = page.locator(".lf-response-control:visible").first(); if (await f.count()) await f.click(); else { console.log(browserName, how, width, "no box"); return; } }
    else { const b = (await tipState(page)).box; if (!b) { console.log(browserName, how, width, "no figures"); return; } await page.mouse.move(b[0]! + 10, b[1]! + 35, { steps: 6 }); await page.mouse.down(); await page.mouse.up(); }
    await page.waitForTimeout(500); await page.keyboard.type("again"); await page.screenshot({ path: `${OUT}/${browserName}-commented-${how}-${width}.png` });
    await page.keyboard.press("Enter"); await page.waitForTimeout(700);
    console.log(browserName, how, width, JSON.stringify((await s.readEvents()).slice(2).map((e) => [e.kind, e["parent"] ?? null, e["text"]])));
  });
