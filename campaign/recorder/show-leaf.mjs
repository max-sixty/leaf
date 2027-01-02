// Prints findings grouped by what happened: node show-leaf.mjs DIR [--kind=RE] [--act=RE] [--full] [--not=RE]
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
const dir = process.argv[2];
const o = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const kind = new RegExp(o("kind", ".")), not = new RegExp(o("not", "^$")), act = new RegExp(o("act", "."));
const groups = new Map(); let n = 0, errors = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const r = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
  for (const a of r.acts) {
    const id = `${r.page} ${r.browser} ${r.route} ${a.state} «${(a.name ?? "").slice(0, 24)}» ${a.gesture}/${a.agent}`;
    if (!act.test(id)) continue;
    n++;
    if (a.error) { errors++; if (process.argv.includes("--errors")) console.log("ERR", id, a.error.slice(0, 150)); continue; }
    for (const x of [...a.found, ...(a.undo?.found ?? []).map((u) => ({ ...u, kind: `undo:${u.kind}` }))]) {
      if (!kind.test(x.kind)) continue;
      const { kind: k, sure, phase, from, until, regions, box, mine, ...rest } = x;
      const what = (Array.isArray(x.of) ? x.of : []).map(({ key, was, became }) => `${key.split(">").slice(-2).join(">")}: ${String(was).slice(0, 50)} → ${String(became).slice(0, 50)}`);
      const sig = `${sure ? "●" : "○"} ${k} [${phase}]${mine ? " own" : ""} ${what[0]?.replace(/\[[0-9a-f]+\]|\d+/g, "#") ?? ""}`;
      if (not.test(sig)) continue;
      const g = groups.get(sig) ?? { all: [] }; groups.set(sig, g);
      g.all.push(`${id} ${Math.round(from)}-${Math.round(until)} ${JSON.stringify(Array.isArray(x.of) ? { count: x.count, what: process.argv.includes("--full") ? what : undefined } : rest).slice(0, 400)}`);
    }
  }
}
for (const [s, g] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`${s}  ×${g.all.length}\n${g.all.slice(0, Number(o("n", 3))).map((x) => `     ${x}`).join("\n")}`);
console.log(`${n} acts, ${errors} errors`);
