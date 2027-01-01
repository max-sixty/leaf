// Films every control of a page's playgrounds through one slow press, and reports what
// changed and then changed back, what moved under the pointer, and what never settled.
import { mkdirSync, writeFileSync } from "node:fs";
const OUT = process.env.FILM_OUT, TAG = process.env.FILM_TAG ?? "page";
const LIMIT = Number(process.env.FILM_LIMIT ?? 45), ROUTE = process.env.FILM_ROUTE ?? "mouse";

const install = () => {
  const P = "lf-playground";
  const path = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (e.id) { parts.unshift("#" + e.id); break; }
      const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.localName === e.localName) : [e];
      parts.unshift(e.localName + (e.classList[0] ? "." + e.classList[0] : "") + (same.length > 1 ? `:${same.indexOf(e) + 1}` : ""));
    }
    return parts.join(">");
  };
  const read = () => {
    const out = {};
    const roots = [...document.querySelectorAll(P)];
    const els = new Set(roots.flatMap((r) => [...r.querySelectorAll("*")]));
    for (const e of document.querySelectorAll("[popover], .lf-preview, .lf-tooltip, [role=tooltip]")) { els.add(e); for (const c of e.querySelectorAll("*")) els.add(c); }
    for (const e of els) {
      if (["option", "script", "style", "source", "br"].includes(e.localName)) continue;
      if (e.ownerSVGElement) continue;
      const r = e.getBoundingClientRect();
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || (r.width < 2 && r.height < 2)) continue;
      const words = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue.trim()).filter(Boolean).join(" ");
      const s = getComputedStyle(e);
      if (s.display === "contents" && !words) continue;
      const paint = [s.backgroundColor, s.borderTopColor, s.color, s.boxShadow, s.opacity, s.outlineStyle, s.textDecorationLine].join("|");
      out[path(e)] = { w: words.slice(0, 120), r: [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2), p: paint, c: !!e.closest("form"), k: e.matches("label,button,input,select,textarea") };
    }
    return { els: out, scroll: [scrollX, scrollY] };
  };
  let frames = null;
  window.film = {
    read,
    begin() { frames = []; const t0 = performance.now(); const f = () => { if (!frames) return; const fr = frames; requestAnimationFrame(f); setTimeout(() => fr.push({ t: Math.round(performance.now() - t0), phase: window.film.phase, ...read() })); }; requestAnimationFrame(f); },
    phase: "start",
    end() { const f = frames; frames = null; return f; },
  };
  const ctrls = [...document.querySelectorAll(`${P} :is(label, button, select, summary, input:not([type=radio], [type=checkbox], [type=hidden]), textarea)`)]
    .filter((e) => !e.closest("[data-lf-readonly]") && e.checkVisibility() && !(e.localName === "label" && e.querySelector("input:not([type=radio], [type=checkbox]), select, textarea")));
  ctrls.forEach((e, i) => e.setAttribute("data-film", String(i)));
  return ctrls.map((e, i) => ({ i, name: (e.getAttribute("aria-label") || e.innerText || e.name || e.id || e.localName).trim().replace(/\s+/g, " ").slice(0, 50), tag: e.localName, type: e.type ?? "", form: !!e.closest("form"), cls: e.className.slice(0, 40) }));
};

// Runs of one element's state over the frames: [value, firstFrame, lastFrame]
const runs = (vals) => vals.reduce((a, v, i) => (a.length && a.at(-1)[0] === v ? ((a.at(-1)[2] = i), a) : [...a, [v, i, i]]), []);

const judge = (frames, self) => {
  const found = [];
  const keys = new Set(frames.flatMap((f) => Object.keys(f.els)));
  for (const k of keys) {
    const words = frames.map((f) => (f.els[k] ? f.els[k].w || "·" : null));
    const inForm = frames.some((f) => f.els[k]?.c);
    const press = frames.findIndex((f) => f.phase === "down");
    // words or presence: A … B … A, where the return comes after the press began
    const rs = runs(words);
    for (let i = 1; i + 1 < rs.length; i++)
      if (rs[i - 1][0] === rs[i + 1][0] && rs[i][2] >= press && rs[i - 1][1] < rs[i][1] && frames[rs[i + 1][1]].phase !== "leave" && frames[rs[i-1][1]].phase !== "away")
        found.push({ kind: "blink", el: k, was: rs[i - 1][0], became: rs[i][0], for: frames[rs[i + 1][1]].t - frames[rs[i][1]].t, phase: frames[rs[i][1]].phase, back: frames[rs[i + 1][1]].phase });
    // movement of a control while the user is at it
    const at = frames.map((f) => (f.els[k]?.k ? f.els[k].r.join() : null)).filter(Boolean);
    const inPage = frames.map((f) => (f.els[k]?.k ? [f.els[k].r[0] + f.scroll[0], f.els[k].r[1] + f.scroll[1]].join() : null)).filter(Boolean);
    if (inForm && new Set(at).size > 1) {
      const a = at[0].split(",").map(Number); let most = 0;
      for (const b of at) { const n = b.split(",").map(Number); most = Math.max(most, Math.abs(n[0] - a[0]), Math.abs(n[1] - a[1])); }
      const p0 = inPage[0].split(",").map(Number);
      const own = Math.max(...inPage.map((b) => { const n = b.split(",").map(Number); return Math.max(Math.abs(n[0] - p0[0]), Math.abs(n[1] - p0[1])); }));
      most = Math.min(most, own);
      if (most >= 1) found.push({ kind: "moves", el: k, by: most });
    }
  }
  const sc = new Set(frames.map((f) => f.scroll.join()));
  if (sc.size > 1) found.push({ kind: "scrolls", seen: [...sc].slice(0, 5) });
  return found;
};

export async function run(page) {
  mkdirSync(OUT, { recursive: true });
  const view = page.viewportSize();
  const ctrls = await page.evaluate(install);
  const report = { tag: TAG, url: page.url(), controls: ctrls.length, acts: [] };
  const shots = async (name) => page.screenshot({ path: `${OUT}/${name}.png` });
  await shots(`${TAG}-start`);
  if (ROUTE === "keys") {
    await page.evaluate(() => { const pg = document.querySelector("lf-playground"); const a = document.createElement("span"); a.tabIndex = -1; a.id = "film-start"; pg.before(a); a.focus(); });
    let last = null;
    for (let i = 0; i < LIMIT; i++) {
      const phase = (p) => page.evaluate((p) => { window.film.phase = p; }, p);
      const n = `${TAG}-k${String(i).padStart(2, "0")}`;
      await phase("before"); await page.evaluate(() => window.film.begin()); await page.waitForTimeout(60);
      await phase("hover"); await page.keyboard.press("Tab"); await page.waitForTimeout(450);
      const at = await page.evaluate(() => { const e = document.activeElement; if (!e?.closest("lf-playground")) return null; const r = e.getBoundingClientRect(); const lab = e.closest("label") ?? e; const m = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { name: (e.getAttribute("aria-label") || lab.innerText || e.name || e.localName).trim().replace(/\s+/g, " ").slice(0, 50), tag: e.localName, type: e.type ?? "", seen: !!m && (m === e || e.contains(m) || lab.contains(m)), inView: r.top >= 0 && r.bottom <= innerHeight }; });
      await shots(`${n}-1arrive`);
      if (!at) { await page.evaluate(() => window.film.end()); if (last) break; last = null; if (i > 6) break; continue; }
      last = at;
      const key = ["radio", "range", "number", "select-one"].includes(at.type) ? "ArrowDown" : at.type === "checkbox" || at.tag === "button" || at.tag === "summary" ? "Space" : null;
      if (key) {
        const focusOf = () => page.evaluate(() => { const e = document.activeElement; return (e?.getAttribute("aria-label") || e?.closest("label")?.innerText || e?.name || e?.localName || "").trim().slice(0, 40); });
        const f0 = await focusOf();
        await phase("down"); await page.keyboard.down(key); await page.waitForTimeout(140); await shots(`${n}-2down`);
        await phase("up"); await page.keyboard.up(key); await page.waitForTimeout(450); await shots(`${n}-3settled`);
        at.focusAfter = await focusOf(); at.focusBefore = f0;
      }
      const frames = await page.evaluate(() => window.film.end());
      const found = judge(frames, at);
      if (!at.seen) found.push({ kind: "focus-covered", inView: at.inView });
      if (key === "Space" && at.focusAfter !== at.focusBefore) found.push({ kind: "focus-went", from: at.focusBefore, to: at.focusAfter });
      report.acts.push({ i, ...at, key, frames: frames.length, found });
    }
    writeFileSync(`${OUT}/${TAG}.json`, JSON.stringify(report, null, 1));
    return { acts: report.acts.length, findings: report.acts.reduce((n, a) => n + (a.found?.length ?? 0), 0) };
  }
  for (const c of ctrls.slice(0, LIMIT)) {
    const loc = page.locator(`[data-film="${c.i}"]`);
    try {
      if (!(await loc.isVisible())) { report.acts.push({ ...c, skip: "hidden" }); continue; }
      await loc.scrollIntoViewIfNeeded({ timeout: 2000 });
      const box = await loc.boundingBox();
      const x = c.type === "range" ? box.x + box.width * 0.7 : box.x + Math.min(box.width / 2, 60), y = box.y + box.height / 2;
      const phase = (p) => page.evaluate((p) => { window.film.phase = p; }, p);
      await page.mouse.move(view.width - 3, 3); await page.waitForTimeout(380);
      await phase("away"); await page.evaluate(() => window.film.begin()); await page.waitForTimeout(60);
      const n = `${TAG}-${String(c.i).padStart(2, "0")}`;
      await shots(`${n}-0away`);
      await phase("hover"); await page.mouse.move(x - 4, y); await page.mouse.move(x, y); await page.waitForTimeout(700);
      await shots(`${n}-1hover`);
      const hit0 = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("[data-film]")?.dataset.film ?? null, [x, y]);
      await phase("down"); await page.mouse.down(); await page.waitForTimeout(160);
      await shots(`${n}-2down`);
      await phase("up"); await page.mouse.up(); await page.waitForTimeout(40);
      await shots(`${n}-3up`);
      await page.waitForTimeout(450);
      await shots(`${n}-4settled`);
      const hit1 = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("[data-film]")?.dataset.film ?? null, [x, y]);
      await phase("leave"); await page.mouse.move(view.width - 3, 3); await page.waitForTimeout(380);
      await shots(`${n}-5left`);
      const frames = await page.evaluate(() => window.film.end());
      const found = judge(frames, c);
      if (hit0 !== String(c.i)) found.push({ kind: "covered", hit: hit0 });
      if (hit1 !== hit0) found.push({ kind: "target-moved", from: hit0, to: hit1 });
      report.acts.push({ ...c, at: [x, y], frames: frames.length, found });
      if (c.tag === "select" || (await page.evaluate(() => !!document.querySelector("dialog[open]")))) { await page.keyboard.press("Escape"); await page.waitForTimeout(200); }
    } catch (e) { report.acts.push({ ...c, error: String(e).slice(0, 200) }); await page.mouse.up().catch(() => {}); }
  }
  writeFileSync(`${OUT}/${TAG}.json`, JSON.stringify(report, null, 1));
  return { controls: ctrls.length, acts: report.acts.length, findings: report.acts.reduce((n, a) => n + (a.found?.length ?? 0), 0) };
}
