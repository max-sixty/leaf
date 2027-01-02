import assert from "node:assert/strict";
import test from "node:test";

import { summaryRanges } from "/runtime/records/thread/summary-ranges.js";

const messages = ["a", "b", "c", "d", "e"].map((id) => ({ id, key: id }));

test("summary ranges replace their contiguous originals without taking later messages", () => {
  const summary = {
    id: "s1",
    covers: ["b", "c", "d"],
    text: "Checkpoint",
  };
  const ranges = summaryRanges(messages, [summary]);
  assert.deepEqual(
    ranges.map(({ kind, message, messages: covered }) =>
      kind === "message" ? message.id : covered.map(({ id }) => id),
    ),
    ["a", ["b", "c", "d"], "e"],
  );
});

test("reaction ids inside canonical coverage do not break the visible range", () => {
  const ranges = summaryRanges(messages, [
    {
      id: "s1",
      covers: ["b", "reaction", "c"],
      text: "Includes an omitted reaction",
    },
  ]);
  assert.deepEqual(
    ranges.map(({ kind, message, messages: covered }) =>
      kind === "message" ? message.id : covered.map(({ id }) => id),
    ),
    ["a", ["b", "c"], "d", "e"],
  );
});
