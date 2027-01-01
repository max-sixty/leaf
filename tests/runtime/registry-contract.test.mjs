import assert from "node:assert/strict";
import test from "node:test";
import {
  declaredWords,
  sameStateDefinition,
} from "../../browser/runtime/state/registry-contract.js";
import { servedStateDefinitions } from "../served.mjs";

for (const entry of servedStateDefinitions())
  test(`state definition: ${entry.id}`, () => {
    assert.equal(sameStateDefinition(...entry.definitions), entry.same);
  });

// A package's widget, whose tag Leaf knows nothing of: the words an undo gives back
// come from what its verbs declare, as the definition the action stands under says.
test("an action's words are where its verb declares them, whatever the widget", () => {
  const stands = (record) => ({
    state: { origin: "lf-notes", unit: "widget", record },
  });
  const detail = { value: "The body typed." };
  assert.deepEqual(declaredWords({ detail, meaning: stands({ kind: "body" }) }), [
    "The body typed.",
  ]);
  const scalar = { meaning: stands({ kind: "value", attr: "value" }) };
  assert.deepEqual(
    declaredWords({ detail: { ...detail, words: ["Beside it"] }, ...scalar }),
    ["Beside it"],
  );
  // A verb that records a value alone, one that records nothing and names a field of
  // its own `words`, or one that no definition stands behind, declares none.
  assert.deepEqual(declaredWords({ detail, ...scalar }), []);
  assert.deepEqual(
    declaredWords({ detail: { words: "its own" }, meaning: stands(null) }),
    [],
  );
  assert.deepEqual(declaredWords({ detail }), []);
});
