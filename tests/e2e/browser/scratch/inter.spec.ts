import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "../../harness/fixtures.ts";
import { runLeaf } from "../../harness/serve.ts";
import { marks, OWN, tipState } from "./play.ts";
test.use({ watchShifts: false });
test("interactive export", async ({ page, serve, isolatedSession: session }) => {
  const s = await serve(OWN); const f = path.join(session.dir, "x.html");
  await runLeaf(["page", "export", s.pageDir, "--out", f, "--runtime"], session.env);
  await page.goto(pathToFileURL(f).href); const c = page.locator("#bars"); await expect(c.locator("svg[role=img]")).toBeVisible(); await page.waitForTimeout(1500);
  const m = (await marks(c))[2]!; await page.mouse.move(m.x - 2, m.y); await page.mouse.move(m.x, m.y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(250); console.log("chromium interactive click", JSON.stringify(await tipState(page)));
  await page.keyboard.press("ArrowRight"); await page.waitForTimeout(250); console.log("chromium interactive arrow", JSON.stringify(await tipState(page)));
});
