// A `leaf-dev probe --journey`: press every button and option of the playgrounds from the
// keyboard, over and over as a person stepping through would (KEEP_TIMES, 12), from the
// page as it loads and from each preset's settings, and name each that leaves focus on
// nothing. Then press each setting by mouse from inside the preview. The recorder presses each once, so it can't reach a button's last step.
import { mkdirSync, writeFileSync } from "node:fs";
const { KEEP_OUT: OUT, KEEP_NAME: NAME, KEEP_TIMES = "12" } = process.env;
export async function run(page) {
  mkdirSync(OUT, { recursive: true });
  const LIST = "lf-playground :is(button, input, select, summary)";
  const names = await page.evaluate((LIST) => {
    window.print = () => {};
    return [...new Set([...document.querySelectorAll(LIST)].filter((e) => e.checkVisibility() && !e.disabled && e.type !== "hidden" && e.type !== "submit" && !e.matches(".lf-playground-info")).map((e, i) => e.id || ((e.dataset.keepAt = String(i)), `@${i}`)))];
  }, LIST);
  const find = (name) => (name[0] === "@" ? `[data-keep-at="${name.slice(1)}"]` : `#${CSS_escape(name)}`);
  const CSS_escape = (s) => s.replace(/([^\w-])/g, "\\$1").replace(/^(\d)/, "\\3$1 ");
  const presets = await page.locator("lf-playground button[command='--set']").count();
  const lost = [];
  let pressed = 0;
  for (const name of names) {
    const there = await page.evaluate((s) => { const e = document.querySelector(s); if (!e || e.disabled || !e.checkVisibility({ visibilityProperty: true })) return null; const say = (e.getAttribute("aria-label") || e.labels?.[0]?.innerText || e.innerText || e.id).trim().slice(0, 40); e.focus(); if (document.activeElement !== e) return null; return { say, type: e.type, tag: e.localName }; }, find(name));
    if (!there) continue;
    const key = there.type === "radio" ? "ArrowDown" : there.type === "range" ? "ArrowRight" : there.tag === "select" ? null : /^(number|date)$/.test(there.type) ? "ArrowUp" : /^text/.test(there.type) ? null : "Space";
    if (!key) continue;
    for (let n = 1; n <= (there.tag === "button" && there.type !== "reset" && !(await page.evaluate((s) => document.querySelector(s)?.matches("[command]"), find(name))) ? Number(KEEP_TIMES) : 2); n++) {
      await page.keyboard.press(key);
      pressed++;
      await page.waitForTimeout(350);
      const at = await page.evaluate(() => (document.activeElement === document.body || !document.activeElement ? "nothing" : document.activeElement.id || document.activeElement.localName));
      if (at === "nothing") { lost.push({ name: there.say, id: name, press: n }); break; }
      if (name[0] !== "@" && at !== name && there.tag === "button") break;
    }
    await page.keyboard.press("Escape");
  }
  // A mouse press on a setting leaves focus where it was in the preview (`pressedFromPreview`),
  // so a redraw there can drop it: each setting and preset, from up to three places.
  const places = await page.evaluate(() => {
    const all = [...document.querySelectorAll("lf-playground :is(button, input, a[href], [tabindex='0'])")].filter((e) => !e.closest("form") && !e.closest("[popover]") && e.id && !e.disabled && e.checkVisibility({ visibilityProperty: true }));
    return [...new Set([all[0], all[Math.floor(all.length / 2)], all.at(-1)].filter(Boolean).map((e) => e.id))];
  });
  const dropped = [];
  let tried = 0;
  const settings = await page.evaluate(() => [...document.querySelectorAll("lf-playground form :is(label:has(> [type=radio], > [type=checkbox]), button[command], button[type=reset])")].filter((e) => e.checkVisibility()).slice(0, 40).map((e, i) => ((e.dataset.keepSet = String(i)), i)));
  for (const from of places)
    for (const i of settings) {
      const spot = await page.evaluate(([from, i]) => {
        const e = document.getElementById(from), s = document.querySelector(`[data-keep-set="${i}"]`);
        if (!e?.checkVisibility({ visibilityProperty: true }) || !s?.checkVisibility()) return null;
        s.scrollIntoView({ block: "center", behavior: "instant" });
        e.focus({ preventScroll: true });
        if (document.activeElement !== e) return null;
        const r = s.getBoundingClientRect();
        return [r.left + Math.min(20, r.width / 2), r.top + r.height / 2];
      }, [from, i]);
      if (!spot) continue;
      await page.mouse.click(...spot);
      tried++;
      await page.waitForTimeout(250);
      const at = await page.evaluate(() => (document.activeElement === document.body ? "nothing" : document.activeElement.id));
      if (at === "nothing") dropped.push({ from, setting: await page.evaluate((i) => document.querySelector(`[data-keep-set="${i}"]`).innerText.trim().slice(0, 30) || "Reset", i) });
    }
  writeFileSync(`${OUT}/${NAME}.json`, `${JSON.stringify({ pressed, presets, lost, places, tried, dropped }, null, 1)}\n`);
  return { pressed, tried, dropped: dropped.length, lost: JSON.stringify(lost).replace(/[{}]/g, "") };
}
