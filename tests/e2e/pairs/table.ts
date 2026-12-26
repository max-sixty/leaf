/** Prints the pairs a run played as a table, and then each fault:
 *  `node tests/e2e/pairs/table.ts [.tmp/pairs/chromium.jsonl …]`. */
import fs from "node:fs";
import path from "node:path";
import { faults, type Outcome, waited } from "./matrix.ts";

const files = process.argv.slice(2);
const dir = ".tmp/pairs";
const read = (
  files.length ? files : fs.readdirSync(dir).map((name) => path.join(dir, name))
)
  .flatMap((file) => fs.readFileSync(file, "utf8").trim().split("\n"))
  .map((line) => JSON.parse(line) as Outcome);
// The latest play of each pair stands.
const latest = new Map(
  read.map((o) => [[o.engine, o.place, o.arrival, o.words].join("|"), o]),
);
const outcomes = [...latest.values()];
const unique = (key: "place" | "arrival") => [...new Set(outcomes.map((o) => o[key]))];
const mark = (o: Outcome): string =>
  faults(o).length
    ? "✗"
    : o.joined
      ? "+"
      : o.verdict === "left"
        ? "○"
        : waited(o)
          ? "="
          : "·";

for (const engine of new Set(outcomes.map((o) => o.engine))) {
  const mine = outcomes.filter((o) => o.engine === engine);
  console.log(
    `\n${engine}: ${mine.length} pairs, ${mine.filter((o) => faults(o).length).length} with a fault, ${mine.filter((o) => mark(o) === "=").length} where the version waited\n`,
  );
  console.log(`| | ${unique("place").join(" | ")} |`);
  console.log(
    `|---|${unique("place")
      .map(() => "---")
      .join("|")}|`,
  );
  for (const arrival of unique("arrival")) {
    const cells = unique("place").map((place) =>
      mine
        .filter((o) => o.place === place && o.arrival === arrival)
        .map(mark)
        .join(""),
    );
    console.log(`| ${arrival} | ${cells.join(" | ")} |`);
  }
}
console.log(
  "\n✗ a fault, ○ every letter kept but the box left them, = nothing lost since the version waited, + both devices' texts kept in one draft, as designed, · nothing lost. First mark: before the first letter; second: with words in it.\n",
);
for (const o of outcomes.filter((each) => faults(each).length)) {
  console.log(
    `- ${o.engine}: ${o.place} × ${o.arrival} × ${o.words}: ${faults(o).join(", ")}`,
  );
}
