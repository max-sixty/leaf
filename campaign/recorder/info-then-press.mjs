// A `leaf-dev probe --journey`: press an ⓘ, then an option of the same setting, without
// closing the picture first, and say what the line under the setting read on each frame
// and whether a picture stands afterwards. With --touch it uses a finger, else the mouse.
// PRESS_WAIT is the ms between the two presses, or `shown` for once the picture stands.
// PRESS_OTHER=1 presses the next option rather than the ⓘ's own.
import { mkdirSync, writeFileSync } from "node:fs";
const { PRESS_WAIT = "shown", PRESS_OUT: OUT, PRESS_NAME: NAME, PRESS_OTHER } = process.env;
const DRAWN = () => { const p = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]"); return Boolean(p && getComputedStyle(p).visibility === "visible"); };
export async function run(page) {
  mkdirSync(OUT, { recursive: true });
  const engine = page.context().browser().browserType().name();
  const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0);
  const point = (x, y) => [{ x: Math.round(x), y: Math.round(y) }];
  let press;
  if (!touch) press = async (x, y, mid) => { await page.mouse.move(x - 2, y); await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(160); await mid?.(); await page.mouse.up(); };
  else if (engine === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    press = async (x, y, mid) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(x, y) }); await page.waitForTimeout(160); await mid?.(); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); };
  } else if (engine === "firefox") {
    const s = page._connection.toImpl(page).delegate._session;
    press = async (x, y, mid) => { const touchPoints = point(x, y); await s.send("Page.dispatchTouchEvent", { type: "touchStart", touchPoints, modifiers: 0 }); await page.waitForTimeout(160); await mid?.(); await s.send("Page.dispatchTouchEvent", { type: "touchEnd", touchPoints, modifiers: 0 }); };
  } else press = (x, y) => page.touchscreen.tap(x, y);
  // Found again after each reload, since the tab keeps what an earlier pair set.
  const pairsNow = () => page.evaluate((other) => [...document.querySelectorAll("lf-playground fieldset")].filter((f) => f.querySelector(":scope > .lf-playground-info")).map((f) => {
    const infos = [...f.querySelectorAll(":scope > .lf-playground-info")];
    const labels = infos.map((i) => i.previousElementSibling);
    const picked = (l) => l.querySelector("input")?.checked || l.getAttribute("aria-pressed") === "true";
    if (!infos.length) return null;
    const at = labels.findIndex((l) => !picked(l));
    if (at < 0) return null;
    const on = other ? labels.findIndex((l, i) => i !== at && !picked(l)) : at;
    const all = [...document.querySelectorAll(".lf-playground-info")];
    return on < 0 ? null : { key: [...document.querySelectorAll('lf-playground fieldset')].indexOf(f), info: all.indexOf(infos[at]), on: all.indexOf(infos[on]), set: f.querySelector("legend")?.textContent.trim() ?? "", option: labels[on].innerText.trim().replace(/\s+/g, " ").slice(0, 40), worded: Boolean(f.querySelector(".lf-playground-words")) };
  }).filter(Boolean), Boolean(PRESS_OTHER));
  const all = [];
  for (const { key } of await pairsNow()) {
    await page.reload();
    await page.waitForTimeout(Number(process.env.PRESS_AFTER ?? 1500));
    const pair = (await pairsNow()).find((one) => one.key === key);
    if (!pair) continue;
    const spot = (i, label) => page.evaluate(([i, label]) => {
      const info = document.querySelectorAll(".lf-playground-info")[i];
      const r = (label ? info.previousElementSibling : info).getBoundingClientRect();
      return label ? [r.left + 20, r.top + r.height / 2] : [r.left + r.width / 2, r.top + r.height / 2];
    }, [i, label]);
    await page.evaluate((i) => document.querySelectorAll(".lf-playground-info")[i].scrollIntoView({ block: "center", behavior: "instant" }), pair.info);
    await page.waitForTimeout(500);
    const t0 = Date.now();
    await press(...(await spot(pair.info, false)));
    let drew = null;
    if (PRESS_WAIT === "shown") { await page.waitForFunction(DRAWN, null, { timeout: 5000 }).catch(() => {}); drew = Date.now() - t0; await page.waitForTimeout(300); }
    else await page.waitForTimeout(Number(PRESS_WAIT));
    await page.evaluate((i) => {
      const set = document.querySelectorAll(".lf-playground-info")[i].closest("fieldset");
      const log = (window.lines = []); const t0 = performance.now(); window.lineMarks = [];
      for (const t of ["pointerdown", "pointerup"]) addEventListener(t, () => window.lineMarks.push([Math.round(performance.now() - t0), t]), { capture: true });
      const look = () => { const now = set.querySelector(":scope > .lf-playground-words > [data-lf-playground-shown]")?.innerText ?? "";
        if (log.at(-1)?.[1] !== now) log.push([Math.round(performance.now() - t0), now]); requestAnimationFrame(look); };
      look();
    }, pair.on);
    const stood = await page.evaluate(DRAWN);
    const at = await spot(pair.on, true);
    const shot = (when) => page.screenshot({ path: `${OUT}/${NAME}-${pair.info}-${when}.png`, scale: "css" });
    if (process.env.PRESS_SHOTS) await shot("before");
    await press(...at, process.env.PRESS_SHOTS && (() => shot("held")));
    await page.waitForTimeout(Number(process.env.PRESS_AFTER ?? 1500));
    if (process.env.PRESS_SHOTS) await shot("after");
    const after = await page.evaluate((i) => ({ lines: window.lines, marks: window.lineMarks, picked: document.querySelectorAll(".lf-playground-info")[i].previousElementSibling.querySelector("input")?.checked ?? document.querySelectorAll(".lf-playground-info")[i].previousElementSibling.getAttribute("aria-pressed") }), pair.on);
    all.push({ ...pair, drew, stood, standsAfter: await page.evaluate(DRAWN), ...after });
  }
  writeFileSync(`${OUT}/${NAME}.json`, `${JSON.stringify(all, null, 1)}\n`);
  const flips = all.filter((a) => a.lines.length > 2);
  return { pairs: all.length, worded: all.filter((a) => a.worded).length, flips: flips.length, uninvited: all.filter((a) => a.standsAfter).length, touch };
}
