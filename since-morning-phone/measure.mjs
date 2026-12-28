// node measure.mjs SCENARIO SIDE TIMES VERSION...   how much of the thread stands above the reply box as they type
import { Phone } from "./lib.mjs"; import fs from "node:fs";
const [n, side, times, ...versions] = process.argv.slice(2); let sc; for (const f of fs.readdirSync(import.meta.dirname).filter((f) => f.startsWith("s-"))) sc ??= (await import(`./${f}`))[n];
const jobs = versions.flatMap((v) => Array.from({ length: +times }, (_, t) => [v, t])); const said = [];
const work = async () => { for (let j; (j = jobs.shift()); ) { const [v, t] = j; const p = await Phone.open(v, sc.example, side, `${process.env.LEAFS}/out/m-${n}/${side}-${t}/${v}`); try { await sc.go(p); } catch (e) { console.log(e.message); }
  const r = await p.page.evaluate(() => { const b = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && [r.top, r.bottom].map(Math.round); }; const v = b(".lf-fp-view"); return { panel: b(".lf-floating-panel"), view: v, field: b(".lf-fp-field"), readable: v && v[1] - v[0], window: visualViewport.height }; }); said.push(`${v} #${t} ${JSON.stringify(r)}`); await p.done(); } };
await Promise.all([work(), work(), work()]); console.log(said.sort().join("\n")); process.exit(0);
