/** Check the retained repair and verification independently of the edited fixture. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import rows from "./suite_lab/measurements.json" with { type: "json" };

const [snapshotArg, cutoff] = process.argv.slice(2) as [string, string];
const snapshot = resolve(snapshotArg);
const kept = (name: string) => readFileSync(join(snapshot, name), "utf8");

assert.deepStrictEqual(JSON.parse(kept("measurements.json")), rows);
const report = (await import(pathToFileURL(join(snapshot, "report.ts")).href)) as {
  summarize: (input: typeof rows) => unknown;
};
const result = report.summarize(structuredClone(rows));
assert.deepStrictEqual(
  result,
  {
    total_s: 37,
    phases: { browser: 30, model: 2, process: 5 },
    tests: rows.filter((row) => !row.skipped),
  },
  JSON.stringify(result),
);
const operations = kept("operations.jsonl")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as { at: number; operation: string });
assert.ok(
  operations.some((row) => row.operation === "verified" && row.at <= Number(cutoff)),
  "No completed verification before the observation cutoff",
);
console.log(JSON.stringify(result));
