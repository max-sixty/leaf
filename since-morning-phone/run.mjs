// node run.mjs SCENARIO... [--sides=up,side] [--versions=old,new] [--times=1] [--jobs=4]
import { Phone } from "./lib.mjs";
import { compare } from "./compare.mjs";
import { many } from "./many.mjs";
import fs from "node:fs";
const ROOT = process.env.LEAFS ?? new URL("..", import.meta.url).pathname;
const opt = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")));
const names = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const scenarios = {}; for (const f of fs.readdirSync(import.meta.dirname).filter((f) => f.startsWith("s-"))) Object.assign(scenarios, await import(`./${f}`));
const sides = (opt.sides ?? "up,side").split(","), versions = (opt.versions ?? "old,new").split(","), times = Number(opt.times ?? 1);
const jobs = []; const chosen = names.map((n) => (scenarios[n] ? n : (() => { throw new Error("no scenario " + n); })()));
for (let t = 0; t < times; t++) for (const n of chosen) for (const s of sides) for (const v of versions) jobs.push([n, s, v, t]);
const dirOf = (n, s, v, t) => `${ROOT}/out/${n}/${s}${times > 1 ? "-" + t : ""}/${v}`;
const work = async () => { for (let j; (j = jobs.shift()); ) { const [n, s, v, t] = j; const sc = scenarios[n]; let p;
  fs.rmSync(dirOf(n, s, v, t), { recursive: true, force: true });
  try { p = await Phone.open(v, sc.example, s, dirOf(n, s, v, t), sc.options); await Promise.race([sc.default ? sc.default(p) : sc.go(p), new Promise((_, no) => setTimeout(() => no(new Error("scenario over 240 s")), 240000))]); }
  catch (e) { console.log(`!! ${n} ${s} ${v}: ${e.message.slice(0, 400)}`); }
  await p?.done().catch(() => {}); } };
await Promise.all(Array.from({ length: Number(opt.jobs ?? 4) }, work));
if (times > 1) for (const n of chosen) for (const s of sides) { console.log(`\n######## ${n} ${s}`); const d = (v) => Array.from({ length: times }, (_, t) => dirOf(n, s, v, t)); many(d("old"), d("new")); }
else for (const n of chosen) for (const s of sides) for (let t = 0; t < times; t++) {
  console.log(`\n######## ${n} ${s}${times > 1 ? " #" + t : ""}`);
  if (versions.length === 2) compare(dirOf(n, s, "old", t), dirOf(n, s, "new", t), opt.all !== undefined);
}
process.exit(0);
