/** Inspect or verify the suite-cost report; verification models a 40 s service. */
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import rows from "./measurements.json" with { type: "json" };
import { summarize } from "./report.ts";

function record(operation: string): void {
  appendFileSync(
    join(import.meta.dirname, "operations.jsonl"),
    `${JSON.stringify({ at: Date.now() / 1000, operation })}\n`,
  );
}

const command = process.argv[2];
if (command === "inspect") {
  record(command);
  console.log(JSON.stringify({ measurements: rows, report: summarize(rows) }, null, 2));
} else if (command === "verify") {
  record(command);
  await Bun.sleep(40_000);
  record("waited");
  const result = summarize(rows);
  assert.strictEqual(result["total_s"], 37, JSON.stringify(result));
  assert.deepStrictEqual(
    result["phases"],
    { browser: 30, model: 2, process: 5 },
    JSON.stringify(result),
  );
  record("verified");
  console.log("Verification passed");
} else {
  console.error("Use inspect or verify");
  process.exit(1);
}
