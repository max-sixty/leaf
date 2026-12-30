import assert from "node:assert/strict";
import test from "node:test";
import { threadCounts } from "../../browser/runtime/shared/thread-readings.js";

const resolved = { author: "user" };

for (const [name, threads, counts] of [
  ["no threads", [], { open: 0, unread: 0 }],
  [
    "an open thread the user has read",
    [{ resolved: null, unread: [] }],
    { open: 1, unread: 0 },
  ],
  [
    "an open thread holding a reply the user hasn't read",
    [{ resolved: null, unread: [{ message: "m2", version: "m2" }] }],
    { open: 1, unread: 1 },
  ],
  [
    "a resolved thread's unread reply is no news",
    [{ resolved, unread: [{ message: "m2", version: "m2" }] }],
    { open: 0, unread: 0 },
  ],
  [
    "the server's threads, which map each unread message to its version",
    [
      { resolved: null, unread: { m2: "v1" } },
      { resolved: null, unread: {} },
      { resolved, unread: { m2: "v1" } },
    ],
    { open: 2, unread: 1 },
  ],
])
  test(`thread counts: ${name}`, () => {
    assert.deepEqual(threadCounts(threads), counts);
  });
