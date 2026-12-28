// node run.mjs PLAY TREES ENGINES TRIES [JSON options] ; JOBS at once (3)
import fs from "node:fs";
import { Leaf, open, closeAll, DEEP } from "./lib.mjs";
const [play, trees, engines, tries = "4", opts = "{}"] = process.argv.slice(2);
const o = JSON.parse(opts);
const f = (await import(process.env.FROM ?? "./plays.mjs"))[play];
const jobs = trees.split(",").flatMap((t) => engines.split(",").flatMap((e) => Array.from({ length: +tries }, (_, i) => ({ t, e, i }))));
const out = {};
async function one({ t, e, i }) {
  let leaf, p, r;
  try {
    leaf = await new Leaf(t).start();
    const phone = o.phone && { chromium: { device: "Pixel 7" }, webkit: { device: "iPhone 14" }, firefox: { width: 390, height: 664 } }[e];
    p = await open(leaf, e, { ...phone, init: DEEP + (process.env.INIT ? fs.readFileSync(process.env.INIT, "utf8") : "") });
    r = await f({ leaf, p, e, tap: o.phone && e !== "firefox", ...o });
    if (p.errors.length) r.note += " ERRORS " + p.errors;
  } catch (x) { r = { fail: null, note: "!! " + String(x.message).slice(0, 300) }; }
  if (process.env.SHOT) await p?.screenshot({ path: `${process.env.SHOT}-${t}-${e}-${i}.png` }).catch(() => {});
  if (process.env.TRACE) r.trace = await p?.evaluate(() => window.__trace).catch(() => null);
  await p?.context().close().catch(() => {}); await leaf?.stop();
  (out[`${t} ${e}`] ??= []).push(r);
  if (process.env.V || r.fail === null) console.log(`  ${t} ${e} ${i}: ${r.fail === null ? "NONE" : r.fail ? "FAIL" : "ok"} ${r.note}`);
  if (r.trace) console.log(r.trace.map((x) => "     " + x).join("\n"));
}
await Promise.all(Array.from({ length: +(process.env.JOBS ?? 3) }, async () => { while (jobs.length) await one(jobs.shift()); }));
await closeAll();
console.log(`| ${play} ${opts} | ${engines.split(",").join(" | ")} |\n|---|${engines.split(",").map(() => "---").join("|")}|`);
for (const t of trees.split(",")) console.log(`| ${t} | ${engines.split(",").map((e) => { const r = out[`${t} ${e}`] ?? []; const n = r.filter((x) => x.fail === null).length; return `${r.filter((x) => x.fail).length} of ${r.length - n}${n ? ` (${n} not played)` : ""}`; }).join(" | ")} |`);
process.exit(0);
