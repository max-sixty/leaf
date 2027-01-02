// Press every control in the playgrounds up to 8 times by key; after each press say where focus is.
import { writeFileSync, mkdirSync } from "node:fs";
const { POUT, PNAME } = process.env;
export async function run(page) {
  mkdirSync(POUT, { recursive: true });
  await page.waitForTimeout(1200);
  await page.evaluate(() => {
    window.print = () => {};
    const SEL = "button, select, input:not([type=hidden]), textarea, summary, [tabindex='0'], a[href]";
    const path = (e) => { const p = []; for (; e && e !== document.body; e = e.parentElement) { if (e.id) { p.unshift("#" + e.id); break; } p.unshift(e.localName + ":" + [...e.parentElement.children].indexOf(e)); } return p.join(">"); };
    window.fx = {
      list: () => [...document.querySelectorAll("lf-playground")].flatMap((h) => [...h.querySelectorAll(SEL)]).filter((e) => !e.closest("[popover]") && !e.disabled && e.checkVisibility({ visibilityProperty: true }) && !(e.type === "radio" && !e.checked) && e.tabIndex >= 0).map((e) => ({ path: path(e), tag: e.localName, type: e.type ?? "", info: e.matches(".lf-playground-info"), name: (e.getAttribute("aria-label") || e.closest("label")?.textContent || e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40) })),
      go(p) { const e = [...document.querySelectorAll("lf-playground *")].find((e) => path(e) === p); if (!e || e.disabled) return false; e.focus(); window.fx.el = e; return document.activeElement === e; },
      at() { const a = document.activeElement, e = window.fx.el; return { body: !a || a === document.body, same: a === e, gone: !e.isConnected, disabled: Boolean(e.disabled), hidden: e.isConnected && !e.checkVisibility(), to: a === document.body ? "body" : path(a), y: Math.round(scrollY) }; },
    };
  });
  const out = [], done = new Set();
  const address = page.url().split("#")[0];
  for (let guard = 0; guard < 400; guard++) {
    const c = (await page.evaluate(() => window.fx.list())).find((x) => !done.has(x.path));
    if (!c) break;
    done.add(c.path);
    if (c.info || /^(color|file|date|time|text|email|password|search|number|url|tel)$/.test(c.type) || c.tag === "textarea" || c.tag === "a") continue;
    if (!(await page.evaluate((p) => window.fx.go(p), c.path))) continue;
    const key = { radio: "ArrowDown", range: "ArrowRight", "select-one": "ArrowDown" }[c.type] ?? "Space";
    const times = c.tag === "button" ? 8 : 2;
    for (let k = 1; k <= times; k++) {
      await page.keyboard.press(key);
      await page.waitForTimeout(90);
      if (page.url().split("#")[0] !== address) return { left: c.path };
      let a = await page.evaluate(() => window.fx.at());
      if (a.body) { await page.waitForTimeout(150); a = await page.evaluate(() => window.fx.at()); }
      if (a.body || a.disabled) { const y = a.y; await page.keyboard.press("Space"); await page.waitForTimeout(350); out.push({ ...c, press: k, ...a, scrolled: (await page.evaluate(() => Math.round(scrollY))) - y }); break; }
      if (!a.same) { out.push({ ...c, press: k, moved: true, ...a }); break; }
    }
    await page.keyboard.press("Escape");
  }
  writeFileSync(`${POUT}/${PNAME}.json`, JSON.stringify({ page: PNAME, pressed: done.size, out }, null, 1));
  return { controls: done.size, lost: out.filter((o) => o.body).length, moved: out.filter((o) => o.moved).length };
}
