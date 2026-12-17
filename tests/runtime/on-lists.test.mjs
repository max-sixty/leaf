import assert from "node:assert/strict";
import test from "node:test";
import { itemNoun } from "../../browser/runtime/state/on-lists.js";

// A row of `kind` whose record's source is `source`, as `localOnLists` joins it.
const row = (kind, source, changes = {}) => ({
  kind,
  thread: null,
  ...changes,
  record: { source: { kind: source } },
});

test("question and task rows keep their domain names", () => {
  assert.equal(itemNoun(row("question", "widget")), "question");
  assert.equal(itemNoun(row("question", "message", { thread: "t1" })), "question");
  assert.equal(
    itemNoun(row("task", "update", { owner: "agent", thread: "t1" })),
    "reply",
  );
  assert.equal(itemNoun(row("task", "update", { owner: "agent" })), "answer");
  assert.equal(
    itemNoun(row("task", "update", { owner: "user", thread: "t1" })),
    "resend",
  );
  assert.equal(itemNoun(row("task", "promise", { owner: "agent" })), "task");
});
