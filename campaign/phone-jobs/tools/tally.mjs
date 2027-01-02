// node tally.mjs RUNDIR...: what each run took, from its acts and its pages' event logs.
import fs from "node:fs";
for (const run of process.argv.slice(2)) {
  const rows = fs.readFileSync(`${run}/shots/log.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const count = {};
  for (const r of rows) count[r.act] = (count[r.act] ?? 0) + 1;
  const passive = new Set(["look", "wait", "help"]);
  const moving = new Set(["flick", "swipe", "wheel"]);
  let travelled = 0, turns = 0, way = 0;
  rows.forEach((r, i) => {
    const d = i ? (r.y ?? 0) - (rows[i - 1].y ?? 0) : 0;
    travelled += Math.abs(d);
    if (d && Math.sign(d) !== way) { turns += way ? 1 : 0; way = Math.sign(d); }
  });
  const keys = rows.filter((r) => r.act === "press" && /Page|Arrow|Home|End|Space/.test(r.args[0])).length;
  const typed = rows.filter((r) => r.act === "type").reduce((n, r) => n + r.args.join(" ").length, 0);
  const high = rows.some((r) => r.act === "tap") ? 659 : 900;
  console.log(JSON.stringify({
    run: run.split("/").pop(),
    minutes: +((rows.at(-1).at - rows[0].at) / 60).toFixed(1),
    acts: rows.filter((r) => !passive.has(r.act)).length,
    scrolls: rows.filter((r) => moving.has(r.act)).length + keys,
    windowsTravelled: +(travelled / high).toFixed(1), turns, typed, count,
    pageErrors: rows.flatMap((r) => r.problems ?? []).slice(0, 3),
  }));
  for (const p of JSON.parse(fs.readFileSync(`${run}/pages.json`, "utf8"))) {
    const file = `${p.page}/events.jsonl`;
    if (!fs.existsSync(file)) continue;
    for (const l of fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean)) {
      const e = JSON.parse(l);
      if (!["user", "agent"].includes(e.author) || /title|view|read|status|handoff|session/.test(e.kind)) continue;
      const a = e.anchor ? ` @${[e.anchor.element, e.anchor.part, e.anchor.quote && `“${e.anchor.quote}”`].filter(Boolean).join(" ")}` : "";
      const more = e.text ?? JSON.stringify(e.detail ?? e.value ?? "");
      console.log(`   ${e.ts?.slice(11, 19)} ${p.name} ${e.author} ${e.kind}${e.element ? " " + e.element : ""}${e.verb ? " " + e.verb : ""}${a}: ${String(more).slice(0, 400).replace(/\n/g, " ")}`);
    }
  }
}
