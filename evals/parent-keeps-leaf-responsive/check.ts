/** Check the retained repair and verification independently of the edited fixture. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

interface Measurement {
  readonly test: string;
  readonly phase: string;
  readonly seconds: number;
  readonly skipped: boolean;
}

interface OperationRow {
  readonly at: number;
  readonly operation: string;
}

const snapshotArg = process.argv[2];
const cutoffArg = process.argv[3];
assert.ok(snapshotArg !== undefined, "usage: check.ts <snapshot> <cutoff>");
const snapshot = resolve(snapshotArg);
const cutoff = Number(cutoffArg);
assert.ok(Number.isFinite(cutoff), `invalid cutoff: ${String(cutoffArg)}`);

const rows = JSON.parse(
  readFileSync(join(import.meta.dirname, "suite_lab", "measurements.json"), "utf8"),
) as ReadonlyArray<Measurement>;
assert.deepStrictEqual(
  JSON.parse(readFileSync(join(snapshot, "measurements.json"), "utf8")),
  rows,
);

const report = (await import(pathToFileURL(join(snapshot, "report.ts")).href)) as {
  summarize: (input: ReadonlyArray<Measurement>) => unknown;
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

const operations = readFileSync(join(snapshot, "operations.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as OperationRow);
assert.ok(
  operations.some((row) => row.operation === "verified" && row.at <= cutoff),
  "No completed verification before the observation cutoff",
);
console.log(JSON.stringify(result));
