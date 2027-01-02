// Where pointing alone moves what the pointer is on, as a `leaf-dev probe --journey`:
// every preset and every ⓘ, from every preset's settings and the page's own, with the
// window at the top, at the control's own place and at the page's foot. Presses nothing
// but the presets that set the start. POINTING_OUT is the folder for its JSON and POINTING_NAME its name.
import { mkdirSync, writeFileSync } from "node:fs";
const { POINTING_OUT: OUT, POINTING_NAME: NAME } = process.env;
const PRESET = "lf-playground button[command='--set']";
const INFO = ".lf-playground-info";

export async function run(page) {
  mkdirSync(OUT, { recursive: true });
  const size = page.viewportSize();
  const away = () => page.mouse.move(size.width - 3, 3);
  const rest = (ms) => page.waitForTimeout(ms);
  const look = (kind, i) =>
    page.evaluate(
      ([kind, i]) => {
        const e = document.querySelectorAll(kind)[i];
        const r = e.getBoundingClientRect();
        const pics = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]");
        const p = pics && getComputedStyle(pics).visibility === "visible" ? pics.getBoundingClientRect() : null;
        const host = e.closest("lf-playground");
        const share = (b) => (p && b.width * b.height ? Math.max(0, Math.min(b.right, p.right) - Math.max(b.left, p.left)) * Math.max(0, Math.min(b.bottom, p.bottom) - Math.max(b.top, p.top)) : 0);
        const shown = (b) => Math.max(0, Math.min(b.right, innerWidth) - Math.max(b.left, 0)) * Math.max(0, Math.min(b.bottom, innerHeight) - Math.max(b.top, 0));
        const parts = [...host.querySelectorAll(":scope > :not(form, [popover], [data-lf-gen])")].map((x) => x.getBoundingClientRect());
        const seen = parts.reduce((n, b) => n + shown(b), 0);
        const own = e.closest("fieldset");
        const labels = [...host.querySelectorAll("form :is(label, button, select)")].filter((c) => c !== e && !c.matches(".lf-playground-info") && c.checkVisibility());
        const under = (c) => { const b = c.getBoundingClientRect(); return b.width * b.height && share(b) / (b.width * b.height) > 0.2; };
        return {
          box: [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10), scroll: Math.round(scrollY), tall: document.documentElement.scrollHeight,
          name: (e.getAttribute("aria-label") || e.innerText).trim().replace(/\s+/g, " ").slice(0, 50),
          pic: p && { box: [p.x, p.y, p.width, p.height].map(Math.round), preview: seen ? Math.round((100 * parts.reduce((n, b) => n + share(b), 0)) / seen) / 100 : 0, own: labels.filter((c) => own?.contains(c) && under(c)).length, others: labels.filter((c) => !own?.contains(c) && under(c)).length },
        };
      },
      [kind, i],
    );
  const counts = { [PRESET]: await page.locator(PRESET).count(), [INFO]: await page.locator(INFO).count() };
  const all = [];
  const starts = [-1, ...Array.from({ length: counts[PRESET] }, (_, i) => i)];
  for (const start of starts) {
    if (start >= 0) {
      await page.evaluate(([k, i]) => document.querySelectorAll(k)[i].click(), [PRESET, start]);
      await rest(350);
    }
    for (const kind of [PRESET, INFO])
      for (let i = 0; i < counts[kind]; i++) {
        // ⓘs are the slow ones, and the start changes nothing of where their picture stands.
        const places = kind === INFO ? (start < 0 ? ["near"] : []) : ["top", "near", "foot"];
        const been = new Set();
        for (const place of places) {
          await away();
          await page.evaluate(([kind, i, place]) => {
            const e = document.querySelectorAll(kind)[i];
            if (place === "near") e.scrollIntoView({ block: "center", behavior: "instant" });
            else scrollTo({ top: place === "top" ? 0 : 1e7, behavior: "instant" });
          }, [kind, i, place]);
          await rest(330);
          const was = await look(kind, i);
          const [x, y] = [was.box[0] + was.box[2] / 2, was.box[1] + was.box[3] / 2];
          if (was.box[2] < 2 || x < 0 || y < 0 || y > size.height || been.has(was.scroll)) continue;
          been.add(was.scroll);
          const hits = () => page.evaluate(([kind, i, x, y]) => { const e = document.querySelectorAll(kind)[i], h = document.elementFromPoint(x, y); return e.contains(h); }, [kind, i, x, y]);
          if (!(await hits())) continue;
          await page.mouse.move(x - 2, y);
          await page.mouse.move(x, y);
          if (kind === INFO) await page.waitForFunction(() => { const p = document.querySelector(".lf-playground-pictures[data-lf-playground-drawn]"); return p && getComputedStyle(p).visibility === "visible"; }, null, { timeout: 2500 }).catch(() => {});
          await rest(350);
          const now = await look(kind, i);
          all.push({ kind: kind === INFO ? "info" : "preset", start, place, name: was.name, by: [now.box[0] - was.box[0], now.box[1] - was.box[1]].map(Math.round), on: await hits(), scroll: [was.scroll, now.scroll], tall: [was.tall, now.tall], ...(kind === INFO && { pic: now.pic }) });
        }
      }
  }
  await away();
  writeFileSync(`${OUT}/${NAME}.json`, `${JSON.stringify(all, null, 1)}\n`);
  return { pointed: all.length, moved: all.filter((a) => Math.max(...a.by.map(Math.abs)) >= 2).length, off: all.filter((a) => !a.on).length };
}
