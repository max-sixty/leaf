import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { threadCounts } from "../../browser/runtime/state/thread/model.js";

// `server/records/cross-runtime-folds.test.ts` reads the same cases against the
// server's `threadCounts`, so the panel's marks and Claude Code's band count alike.
const cases = JSON.parse(
  readFileSync(new URL("../thread_count_cases.json", import.meta.url)),
);

for (const { name, threads, counts } of cases) {
  test(`the panel counts threads: ${name}`, () => {
    assert.deepEqual(threadCounts(threads), counts);
  });
}
