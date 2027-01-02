// Point at every preset at four scroll positions, and at every ⓘ; say what moved and what was covered.
import { writeFileSync, mkdirSync } from "node:fs";
const { POUT, PNAME } = process.env;
export async function run(page) {
  mkdirSync(POUT, { recursive: true });
  const view = page.viewportSize();
  await page.waitForTimeout(1500);
  const out = { page: PNAME, presets: [], infos: [] };
  const P = page.locator("lf-playground button[command='--set']");
  const settle = async (ms) => { await page.waitForTimeout(ms); };
  const look = (i) => page.evaluate((i) => {
    const b = document.querySelectorAll("lf-playground button[command='--set']")[i], r = b.getBoundingClientRect();
    return { y: r.top, x: r.left, w: r.width, h: r.height, scroll: scrollY, doc: document.documentElement.scrollHeight, name: b.textContent.trim().replace(/\s+/g, " ").slice(0, 40), pressed: b.getAttribute("aria-pressed") };
  }, i);
  const n = await P.count();
  for (let i = 0; i < n; i++) for (const where of ["top", "middle", "bottom", "end"]) {
    await page.mouse.move(view.width - 3, 3);
    await settle(250);
    await page.evaluate(([i, where]) => {
      const b = document.querySelectorAll("lf-playground button[command='--set']")[i], r = b.getBoundingClientRect();
      const want = where === "top" ? 70 : where === "middle" ? innerHeight / 2 : innerHeight - 70 - r.height;
      scrollTo({ top: where === "end" ? document.documentElement.scrollHeight : scrollY + r.top - want, behavior: "instant" });
    }, [i, where]);
    await settle(200);
    const a = await look(i);
    if (a.w < 3 || a.y < 2 || a.y + a.h > view.height - 2) continue;
    const [x, y] = [a.x + Math.min(24, a.w / 2), a.y + a.h / 2];
    const clear = await page.evaluate(([i, x, y]) => document.querySelectorAll("lf-playground button[command='--set']")[i].contains(document.elementFromPoint(x, y)), [i, x, y]);
    if (!clear) continue;
    await page.mouse.move(x - 2, y); await page.mouse.move(x, y);
    await settle(450);
    const b = await look(i);
    const on = await page.evaluate(([i, x, y]) => document.querySelectorAll("lf-playground button[command='--set']")[i].contains(document.elementFromPoint(x, y)), [i, x, y]);
    const moved = Math.round(b.y - a.y), movedX = Math.round(b.x - a.x);
    const row = { i, name: a.name, where, moved, movedX, on, scroll: [a.scroll, b.scroll].map(Math.round), doc: [a.doc, b.doc] };
    if (Math.abs(moved) > 1 || Math.abs(movedX) > 1 || !on) { row.shot = `${PNAME}.preset${i}.${where}.png`; await page.screenshot({ path: `${POUT}/${row.shot}` }); }
    out.presets.push(row);
  }
  const I = page.locator(".lf-playground-info"), m = await I.count();
  for (let i = 0; i < m; i++) {
    await page.mouse.move(view.width - 3, 3);
    await settle(150);
    const info = I.nth(i);
    await info.scrollIntoViewIfNeeded().catch(() => {});
    const box = await info.boundingBox();
    if (!box) continue;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x - 2, y); await page.mouse.move(x, y);
    await page.waitForFunction(() => { const p = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]"); return p && getComputedStyle(p).visibility === "visible"; }, null, { timeout: 3000 }).catch(() => {});
    await settle(200);
    out.infos.push({ i, ...(await page.evaluate(([i, top]) => {
      const e = document.querySelectorAll(".lf-playground-info")[i], r0 = e.getBoundingClientRect(), p = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]");
      const row = { moved: Math.round(r0.top - top) };
      if (!p) return row;
      const r = p.getBoundingClientRect(), over = (q) => Math.max(0, Math.min(r.right, q.right) - Math.max(r.left, q.left)) * Math.max(0, Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top));
      const host = e.closest("lf-playground"), win = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      const seen = (q) => Math.max(0, Math.min(win.right, q.right) - Math.max(0, q.left)) * Math.max(0, Math.min(win.bottom, q.bottom) - Math.max(0, q.top));
      const parts = [...host.querySelectorAll(":scope > :not(form, [popover], [data-lf-gen])")].map((c) => c.getBoundingClientRect());
      const vis = parts.reduce((n, q) => n + seen(q), 0);
      const own = e.closest("fieldset") ?? e.closest("label");
      const sets = [...host.querySelectorAll("form label, form fieldset, form button:not(.lf-playground-info)")].filter((c) => c.checkVisibility() && !own?.contains(c) && !c.contains(e) && over(c.getBoundingClientRect()) > 0.2 * c.getBoundingClientRect().width * c.getBoundingClientRect().height);
      const mates = own ? [...own.querySelectorAll("label")].filter((c) => !c.contains(e) && over(c.getBoundingClientRect()) > 0.2 * c.getBoundingClientRect().width * c.getBoundingClientRect().height) : [];
      return { ...row, w: Math.round(r.width), h: Math.round(r.height), preview: vis ? Math.round(100 * parts.reduce((n, q) => n + over(q), 0) / vis) : null, others: sets.length, mates: mates.length };
    }, [i, box.y])) });
  }
  writeFileSync(`${POUT}/${PNAME}.json`, JSON.stringify(out));
  return { presets: out.presets.length, moved: out.presets.filter((p) => Math.abs(p.moved) > 1 || !p.on).length, infos: out.infos.length };
}
