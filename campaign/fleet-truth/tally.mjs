/** node tally.mjs LAB...: what judge.mjs found over several labs, each life counted once, from
 *  the last lab that lived it to its end. Reads each $LAB/judged.json. */
import fs from "node:fs";
const lives = new Map();
for (const lab of process.argv.slice(2)) {
  const { all } = JSON.parse(fs.readFileSync(`${lab}/judged.json`, "utf8"));
  const broke = new Set(
    fs
      .readFileSync(`${lab}/notes.jsonl`, "utf8")
      .split("\n")
      .filter((l) => l.includes('"what":"broke"'))
      .map((l) => JSON.parse(l).life),
  );
  for (const life of new Set(all.map((a) => a.life))) {
    const own = all.filter((a) => a.life === life);
    const kept = lives.get(life);
    if (kept && !kept.broke && broke.has(life)) continue;
    lives.set(life, { lab, broke: broke.has(life), own });
  }
}
const own = [...lives.values()].flatMap((l) =>
  l.own.map((a) => ({ lab: l.lab.split("/").at(-1), ...a })),
);
const count = (list, by) =>
  list.reduce((n, a) => ((n[by(a)] = (n[by(a)] ?? 0) + 1), n), {});
console.log(
  lives.size,
  "lives",
  new Set(own.map((a) => a.life + a.state)).size,
  "states",
  own.length,
  "claims",
  JSON.stringify(count(own, (a) => a.verdict)),
);
console.log(
  "by claim",
  JSON.stringify(count(own, (a) => `${a.claim} ${a.verdict}`)),
);
for (const a of own.filter((a) => a.verdict !== "right"))
  console.log(
    a.verdict,
    a.lab,
    a.life,
    `[${a.state}]`,
    a.claim,
    `want ${JSON.stringify(a.want)} got ${JSON.stringify(a.got)}`,
    `wrong ${(a.wrongFor / 1000).toFixed(0)} s of ${(a.heldFor / 1000).toFixed(0)} s`,
  );
