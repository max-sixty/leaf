import assert from "node:assert/strict";
import test from "node:test";

import { facePlaces, summaryRanges } from "/runtime/records/thread/summary-ranges.js";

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

test("a face stands after the range holding the last message said before it, or first", () => {
  // The transcript hands no step to the ranges: it draws each as a face.
  const thread = [
    { id: "a", key: "a" },
    { id: "c", key: "c" },
    { id: "d", key: "d" },
    { id: "e", key: "e" },
  ].map((message, index) => ({ ...message, sequence: (index + 1) * 10 }));
  const folded = {
    id: "s1",
    covers: ["b", "c", "d"],
    text: "Checkpoint",
  };
  const place = facePlaces(summaryRanges(thread, [folded]));
  // After a message of its own, and after a summary holding the message before it,
  // even where the face falls inside the summary's interval.
  assert.deepEqual([15, 25, 35, 45].map(place), [0, 1, 1, 2]);
  assert.equal(place(0), -1);
  // A turn the log hasn't placed yet stands before no face, even among turns it has.
  const unplaced = facePlaces(
    summaryRanges(
      [10, Infinity, 30].map((sequence, index) => ({ id: `u${index}`, sequence })),
      [],
    ),
  );
  assert.deepEqual([5, 15, 35].map(unplaced), [-1, 0, 2]);
});

test("placing a thread's faces reads each turn once and halves the turns for each face", () => {
  // A thread where the agent's step follows each turn, counting the reads of where each
  // turn was said and each comparison with where a face was.
  const work = (length) => {
    let reads = 0;
    let comparisons = 0;
    const turns = Array.from({ length }, (_, index) =>
      Object.defineProperty({ id: `m${index}` }, "sequence", {
        get: () => {
          reads += 1;
          return index * 10;
        },
      }),
    );
    const place = facePlaces(summaryRanges(turns, []));
    // A thread with no face to place reads none of its turns.
    assert.equal(reads, 0);
    const places = turns.map((_, index) =>
      place({
        valueOf: () => {
          comparisons += 1;
          return index * 10 + 5;
        },
      }),
    );
    assert.deepEqual(
      places,
      turns.map((_, index) => index),
    );
    return { reads, comparisons };
  };
  for (const length of [32, 128]) {
    const { reads, comparisons } = work(length);
    assert.equal(reads, length);
    const bound = length * (Math.log2(length) + 1);
    assert.ok(comparisons <= bound, `${comparisons} comparisons place ${length} faces`);
  }
});
