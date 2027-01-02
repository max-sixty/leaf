// In a context of its own, with no instrumentation: what each ⓘ does, and how soon.
export async function run(given) {
  const browser = given.context().browser(), name = browser.browserType().name();
  const ctx = await browser.newContext({ viewport: given.viewportSize(), deviceScaleFactor: 2, storageState: await given.context().storageState() });
  const page = await ctx.newPage(); const errs = []; page.on("pageerror", (e) => errs.push(String(e).slice(0, 120)));
  await page.goto(given.url()); await page.locator(".lf-playground-info").first().waitFor(); await page.waitForTimeout(2000);
  const I = page.locator(".lf-playground-info"), n = await I.count(), out = [];
  for (let i = 0; i < n; i++) {
    await page.mouse.move(3, 3); await page.waitForTimeout(300);
    await I.nth(i).scrollIntoViewIfNeeded(); const b = await I.nth(i).boundingBox(); const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    const t0 = Date.now(); await page.mouse.move(x - 1, y); await page.mouse.move(x, y);
    let ms = null, seen = false;
    while (Date.now() - t0 < 4500) { const s = await page.evaluate(() => { const p = document.querySelector(".lf-playground-pictures"); return p ? (p.hasAttribute("data-lf-playground-drawn") ? 2 : 1) : 0; }); if (s === 2) { ms = Date.now() - t0; break; } if (s === 1) seen = true; if (s === 0 && seen) break; await page.waitForTimeout(20); }
    out.push(ms ?? "none");
    if (i === 1) { await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOT}.${name}.png` }); }
  }
  await ctx.close();
  return { n, none: out.filter((o) => o === "none").length, out, errs: errs.length, first: errs[0] };
}
