// Counts a sweep's findings by what happened: node sum.mjs DIR [--kind=REGEX] [--all]
//
// One row for each kind, moment and sort of control, with the controls it met and the
// pages, browsers, routes and sizes it was met in. `--all` adds the unsure and the unseen,
// and `--kind` lists that kind's findings a control at a time.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
const [dir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const kind = process.argv.find((a) => a.startsWith("--kind="))?.slice(7);
const all = process.argv.includes("--all");
const rows = new Map();
const times = {};
let runs = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const r = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
  const [page, browser, route, size] = r.page.split(".");
  runs++;
  (times[`${route} ${browser}`] ??= []).push(r);
  for (const a of r.acts) {
    if (a.error) console.log(`error ${r.page} «${a.name}» ${a.error.slice(0, 120)}`);
    for (const f of a.found) {
      const standing = f.unseen ? "unseen" : f.sure ? "sure" : "unsure";
      if (kind) {
        const { kind: k, sure, says, picture, where, box, phase, press, drew, face, ...rest } = f;
        if (new RegExp(kind).test(k) && (all || !f.unseen)) console.log(`${standing} ${k} [${phase}] ${r.page} ${a.kind || a.type || a.tag} «${a.name.slice(0, 30)}» ${JSON.stringify(rest).slice(0, 260)} ${picture}`);
        continue;
      }
      if (!all && standing !== "sure") continue;
      const key = `${standing} ${f.kind} [${f.phase ?? "reach"}] ${a.kind || a.type || a.tag}`;
      const row = rows.get(key) ?? { n: 0, layouts: {}, pages: {}, browsers: {}, routes: {}, like: f.picture };
      rows.set(key, row);
      row.n++;
      for (const [group, name] of [["layouts", a.layout ? "controls" : "own layout"], ["pages", page], ["browsers", browser], ["routes", `${route}-${size}`]]) row[group][name] = (row[group][name] ?? 0) + 1;
    }
  }
}
const list = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ");
for (const [key, r] of [...rows].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`${key}: ${r.n}\n    ${list(r.layouts)} · ${list(r.pages)}\n    ${list(r.browsers)} · ${list(r.routes)}\n    ${r.like}`);
const middle = (v) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
console.log(`${runs} runs`);
for (const [key, rs] of Object.entries(times)) {
  const acts = rs.flatMap((r) => r.acts.filter((a) => a.ms));
  console.log(`  ${key}: ${acts.length} acts, ${middle(acts.map((a) => a.ms))} ms in the middle, ${Math.max(...acts.map((a) => a.ms))} at most; reading a frame ${middle(acts.map((a) => Math.round((10 * a.read) / Math.max(1, a.frames)) / 10))} ms`);
}
