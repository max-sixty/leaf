// node focus.mjs SCENARIO SIDE TIMES VERSION...   where focus is at the end
import { Phone } from "./lib.mjs"; import fs from "node:fs";
const [n, side, times, ...versions] = process.argv.slice(2); let sc; for (const f of fs.readdirSync(import.meta.dirname).filter((f) => f.startsWith("s-"))) sc ??= (await import(`./${f}`))[n];
const jobs = versions.flatMap((v) => Array.from({ length: +times }, (_, t) => [v, t])); const said = [];
const work = async () => { for (let j; (j = jobs.shift()); ) { const [v, t] = j; const p = await Phone.open(v, sc.example, side, `${process.env.LEAFS}/out/f-${n}/${side}-${t}/${v}`); try { await sc.go(p); } catch (e) { console.log(e.message); }
  const s = p.steps.at(-1); said.push(`${v} #${t} focus=${s.focus?.slice(0, 60)} logged=${s.events.map((e) => e.kind + ":" + e.verb)} ${s.fail ?? ""}`); await p.done(); } };
await Promise.all([work(), work(), work()]); console.log(said.sort().join("\n")); process.exit(0);
