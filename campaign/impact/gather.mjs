// Every ⓘ of a page: point at it, and picture the picture and the window.
import fs from "node:fs";
const OUT = process.env.OUT, NAME = process.env.NAME;
export async function run(given) {
  const size = given.viewportSize();
  const context = await given.context().browser().newContext({ viewport: size, deviceScaleFactor: 2, reducedMotion: "reduce", storageState: await given.context().storageState() });
  const page = await context.newPage();
  await page.goto(given.url());
  await page.locator("lf-playground form").first().waitFor();
  await page.waitForTimeout(2500);
  fs.mkdirSync(`${OUT}/${NAME}`, { recursive: true });
  const infos = page.locator(".lf-playground-info");
  const n = await infos.count(), all = [];
  for (let i = 0; i < n; i++) {
    const info = infos.nth(i);
    await page.mouse.move(2, 2);
    await page.waitForTimeout(150);
    await info.scrollIntoViewIfNeeded().catch(() => {});
    const box = await info.boundingBox();
    if (!box) continue;
    const label = await info.evaluate((e) => { const l = e.closest("label") ?? e.parentElement.querySelector("label, button") ?? e.parentElement; const set = e.closest("fieldset")?.querySelector(":scope > legend")?.textContent.trim() ?? "";
      const on = (l.querySelector("input") ?? l.control)?.checked ?? l.getAttribute("aria-pressed") === "true"; return { set, label: (l.querySelector("strong")?.textContent ?? l.textContent).trim().replace(/\s+/g, " ").slice(0, 40), on }; });
    await page.mouse.move(box.x + box.width / 2 - 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const t0 = Date.now();
    await page.waitForFunction(() => { const p = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]"); return p && getComputedStyle(p).visibility === "visible"; }, null, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(250);
    const at = await page.evaluate(() => { const p = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]"); if (!p) return null; const r = p.getBoundingClientRect();
      const form = document.querySelector("lf-playground > form").getBoundingClientRect(), host = document.querySelector("lf-playground").getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, form: [form.x, form.y, form.width, form.height].map(Math.round), host: [host.x, host.y, host.width, host.height].map(Math.round) }; });
    all.push({ i, ...label, ms: Date.now() - t0 - 250, at });
    if (at) {
      await page.screenshot({ path: `${OUT}/${NAME}/${i}.pic.png`, clip: { x: at.x, y: at.y, width: at.w, height: at.h } });
      await page.screenshot({ path: `${OUT}/${NAME}/${i}.win.jpg`, type: "jpeg", quality: 70, scale: "css" });
    }
  }
  fs.writeFileSync(`${OUT}/${NAME}/all.json`, JSON.stringify(all, null, 1));
  await context.close();
  return all.map(({ set, label, on, at }) => [set, label, on, at && [at.w, at.h].map(Math.round)]);
}
