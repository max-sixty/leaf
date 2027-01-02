// Counts exam runs by what a person would call it: node count-exam.mjs DIR... [--list]
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
const dirs = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const KIND = { words: "words change and change back", "aim-lost": "moves from under", "aim-moves": "moves from under", "focus-lost": "keyboard loses place", "focus-back": "keyboard loses place", "focus-hidden": "keyboard loses place", "off-acts": "let go off it, still acts", "out-of-reach": "out of reach", "covers-aim": "covers the aim", stays: "stays after", "slider-off": "slider off" };
let presses = 0, runs = 0;
const rows = {};
for (const dir of dirs) for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const r = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
  runs++;
  for (const a of r.acts) {
    if (a.skip || !a.ms || a.stop) continue;
    presses++;
    for (const f of a.found) {
      if (!f.sure && !(f.unseen && f.kind === "words")) continue;
      const key = `${KIND[f.kind] ?? f.kind} · ${f.kind}${f.unseen ? " (unseen)" : ""} · ${f.phase} · ${a.layout ? "controls" : "own"} ${a.kind || a.type || a.tag}`;
      const row = (rows[key] ??= { n: 0, where: {}, list: [] });
      row.n++;
      const w = r.page.split(".").slice(0, 3).join(" ");
      row.where[w] = (row.where[w] ?? 0) + 1;
      row.list.push(`${r.page} «${a.name.slice(0, 40)}» by ${f.by ?? ""} ${JSON.stringify(f.why ?? {})} ${f.picture}`);
    }
  }
}
console.log(`${runs} runs, ${presses} presses`);
for (const [k, r] of Object.entries(rows).sort()) { console.log(`${r.n}  ${k}   ${Object.entries(r.where).map(([w, n]) => `${w} ${n}`).join(", ").slice(0, 400)}`); if (process.argv.includes("--list")) for (const l of r.list) console.log(`      ${l}`); }
