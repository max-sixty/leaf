// Counts a folder of runs by cause: node count-answers.mjs DIR [--list=CAUSE]
// A cause is a rule over what a finding names; what no rule takes is listed as "other".
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
const dir = process.argv[2];
const list = process.argv.find((a) => a.startsWith("--list="))?.slice(7);
const says = (f) => (f.where ?? []).join(" ");
const CAUSES = [
  ["deck loses focus after a suggestion", (a, f, p) => p === "developer/deck" && f.kind === "focus-lost" && /^(Accept|Reject)/.test(a.name) && a.act !== "double"],
  ["deck loses focus after a double press", (a, f, p) => /deck|catch-up/.test(p) && f.kind === "focus-lost" && a.act === "double"],
  ["undo loses focus", (a, f) => f.kind === "focus-lost" && a.act === "undo"],
  ["focus lost as its button goes", (a, f, p) => /rehearsal|flat-hunt/.test(p) && f.kind === "focus-lost" && a.act !== "off"],
  ["focus cleared by a press let go elsewhere", (a, f) => f.kind === "focus-lost" && a.act === "off"],
  ["answered question shows as Done first", (a, f, p) => p === "developer/open-items" && /lf-oi-/.test(says(f)) && /return/.test(f.kind)],
  ["keys or pips hide while held", (a, f) => f.phase === "held" && /lf-key-badge|lf-stop|lf-binding|lf-compose-placeholder|lf-fp-|lf-table-mark|lf-unread-dot/.test(says(f))],
  ["margin marker blinks", (a, f) => /lf-margin-(cluster|options|marker|entry)/.test(says(f))],
  ["question bar blinks", (a, f) => /lf-question-bar/.test(says(f))],
  ["held Enter repeats", (a, f) => a.act === "enter" && f.phase === "held"],
  ["moved on purpose", (a, f) => ["focus-moved", "scrolls"].includes(f.kind) || ((f.kind === "aim-shifts" || f.kind === "aim-moves") && f.scrolled)],
];
const sum = {};
let acts = 0;
const runs = {};
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  const r = JSON.parse(readFileSync(path.join(dir, file)));
  const way = `${r.engine} ${r.route}`;
  for (const a of r.acts) {
    acts++;
    (runs[way] ??= { pages: new Set(), acts: 0, clean: 0 }).pages.add(r.page);
    runs[way].acts++;
    if (!a.found?.length) runs[way].clean++;
    for (const [cause, rule] of CAUSES) {
      // Whether this act could have shown it: the same control, whatever it found.
      const hit = (a.found ?? []).filter((f) => !f.cause && rule(a, f, r.page));
      if (!hit.length) continue;
      for (const f of hit) f.cause = cause;
      const c = ((sum[cause] ??= {})[`${r.page} · ${way}`] ??= { acts: 0, names: new Set() });
      c.acts++;
      c.names.add(`${a.name.slice(0, 32)} (${a.act})`);
    }
    for (const f of a.found ?? []) if (!f.cause) { const c = ((sum.other ??= {})[`${f.kind} ${r.page} · ${way}`] ??= { acts: 0, names: new Set() }); c.acts++; c.names.add(`${a.name.slice(0, 32)} (${a.act}) ${says(f).slice(0, 40)}`); }
  }
}
console.log(`${acts} acts`);
for (const [way, r] of Object.entries(runs)) console.log(`  ${way}: ${r.pages.size} pages, ${r.acts} acts, ${r.clean} with nothing found`);
for (const [cause, at] of Object.entries(sum)) {
  console.log(`\n${cause}: ${Object.values(at).reduce((n, c) => n + c.acts, 0)}`);
  if (list === undefined || cause.includes(list)) for (const [where, c] of Object.entries(at)) console.log(`  ${where}: ${c.acts}${list === undefined ? "" : " — " + [...c.names].slice(0, 8).join("; ")}`);
}
