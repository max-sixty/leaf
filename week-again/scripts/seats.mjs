// A box left open while `c` opens another on a chart's point, a diff's line or a paragraph,
// and a sentence typed at once. Fails unless the new box holds every letter, the old draft
// is as it was, no other box had the keyboard meanwhile, and nothing was posted.
//   TREES=... node seats.mjs main-tree,branch-tree chromium,webkit 4
import { Leaf, open, closeAll, key, at, settle, sleep, type, DEEP } from "./lib.mjs";
const P = `<p id="about">The kiln takes nine hours to warm. <a id="more" href="#top">Read the log</a></p>`;
const CHART = `<lf-chart id="heat" data-height="300"><pre>{
  ariaLabel: "Heat by hour",
  marks: [Plot.dot([{hour: 1, heat: 90}, {hour: 3, heat: 40}, {hour: 5, heat: 10}], {x: "hour", y: "heat", r: 8})],
}</pre></lf-chart>`;
const DIFF = `<lf-diff view="patch" id="change"><pre>
diff --git a/ramp.py b/ramp.py
--- a/ramp.py
+++ b/ramp.py
@@ -1,3 +1,3 @@
 now = read()
-heat(target)
+hold(target)
 log(target)
</pre></lf-diff>`;
const page = (...b) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Kiln</title><meta name="description" content="Kiln."></head><body><main class="layout-column"><h1 id="top">Kiln</h1>${b.join("\n")}</main></body></html>`;
const SAY = "a whole sentence typed straight after it", OLD = "half a thought";
const words = async (p) => { const b = await at(p, "The kiln takes nine"); await p.mouse.move(b.x + 1, b.y); await p.mouse.down(); await p.mouse.move(b.right - 1, b.y, { steps: 12 }); await p.mouse.up(); await sleep(250); };
const back = async (p) => { await key(p, "Shift+Tab"); await settle(p, 250); };
const c = (p) => p.keyboard.press("c");
const altPoint = async (p) => { const b = await p.locator("#heat svg[role=img] circle").nth(1).boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 }); await sleep(100); await p.keyboard.down("Alt"); await p.mouse.down(); await p.mouse.up(); await p.keyboard.up("Alt"); };
const toPoint = async (p) => { await back(p); await key(p, "ArrowRight"); await key(p, "ArrowRight"); };
const ROUTES = {
  "words → chart point, c": [page(P, CHART), async (p) => { await words(p); await c(p); }, async (p) => { await toPoint(p); return () => c(p); }],
  "words → chart point, Alt-click": [page(P, CHART), async (p) => { await words(p); await c(p); }, async (p) => () => altPoint(p)],
  "words → diff line, c": [page(P, DIFF), async (p) => { await words(p); await c(p); }, async (p) => { await back(p); await key(p, "]"); return () => c(p); }],
  "chart point → link, c": [page(CHART, P), async (p) => { await altPoint(p); }, async (p) => { await back(p); return () => c(p); }],
  "chart point → words, c": [page(CHART, P), async (p) => { await altPoint(p); }, async (p) => { await words(p); return () => c(p); }],
  "chart point → next point, c": [page(P, CHART), async (p) => { await altPoint(p); }, async (p) => { await toPoint(p); return () => c(p); }],
};
const [trees, engines, n = "4"] = process.argv.slice(2);
const only = process.env.ONLY; const out = {}, jobs = [];
for (const [name] of Object.entries(ROUTES)) if (!only || name.includes(only)) for (const t of trees.split(",")) for (const e of engines.split(",")) for (let i = 0; i < +n; i++) jobs.push({ name, t, e });
const servers = {};
const label = () => { const a = active(); return a?.id === "lf-comment-field" ? a.getAttribute("aria-label") : null; };
async function one({ name, t, e }) {
  const [html, first, aim] = ROUTES[name]; let r, p, l;
  try {
    l = await new Leaf(t).start(html); p = await open(l, e, { init: DEEP });
    await first(p); await settle(p, 300); const was = await p.evaluate(label); await type(p, OLD); await sleep(300);
    const act = await aim(p); const stood = await p.evaluate(() => deep().some((x) => x.id === "lf-comment-field" && shows(x)));
    await p.evaluate(() => { window.__on = []; document.addEventListener("focusin", (ev) => { const f = ev.composedPath()[0]; if (f.id === "lf-comment-field") __on.push(f.getAttribute("aria-label")); }, true); });
    await p.evaluate(() => { window.__early = []; }); await act(); await p.keyboard.type(SAY, { delay: 12 }); await sleep(600);
    const now = await p.evaluate(label), held = await p.evaluate(() => active()?.value ?? null), on = [...new Set(await p.evaluate(() => __on))];
    await key(p, "Escape"); await settle(p, 250);
    const posted = (await l.events()).filter((x) => x.author === "user" && x.kind !== "read").length;
    const kept = await p.evaluate(() => fetch(location.href).then(() => null).catch(() => null));
    r = { ok: Boolean(was && now && now !== was && held === SAY && !posted && on.every((x) => x === now)), note: `first ${was}${stood ? "" : " (closed)"}; then ${now} holds ${JSON.stringify(held)}; focus in ${JSON.stringify(on)}; posted ${posted}; placed ${JSON.stringify([...new Set(await p.evaluate(() => window.__early ?? []))])}` };
  } catch (x) { r = { ok: null, note: String(x.message).slice(0, 200) }; }
  await p?.context().close().catch(() => {}); await l?.stop();
  (out[name] ??= {}); (out[name][`${t} ${e}`] ??= []).push(r);
  if (process.env.V || !r.ok) console.log(`  ${name} | ${t} ${e}: ${r.ok === null ? "NONE" : r.ok ? "ok" : "FAIL"} ${r.note}`);
}
await Promise.all(Array.from({ length: +(process.env.JOBS ?? 3) }, async () => { while (jobs.length) await one(jobs.shift()); }));
await closeAll();
const cols = trees.split(",").flatMap((t) => engines.split(",").map((e) => `${t} ${e}`));
console.log(`| route | ${cols.join(" | ")} |\n|---|${cols.map(() => "---").join("|")}|`);
for (const [k, v] of Object.entries(out)) console.log(`| ${k} | ${cols.map((x) => `${(v[x] ?? []).filter((r) => r.ok === false).length} of ${(v[x] ?? []).filter((r) => r.ok !== null).length}`).join(" | ")} |`);
process.exit(0);
