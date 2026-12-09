import assert from "node:assert/strict";
import test from "node:test";
import {
  declaredWords,
  sameStateDefinition,
  stampedState,
} from "../../browser/runtime/state/registry-contract.js";
import { servedStateDefinitions } from "../served.mjs";

for (const entry of servedStateDefinitions())
  test(`state definition: ${entry.id}`, () => {
    assert.equal(sameStateDefinition(...entry.definitions), entry.same);
  });

const current = {
  origin: "lf-options",
  unit: "widget",
  record: { kind: "attribute", attr: "selected" },
  creates: null,
  decides: false,
  detail: { type: "object" },
};

test("a verb's stamped state answers only the event its writer sends", () => {
  const registry = {
    $states: { "lf-options": { choose: { writer: "user", definition: current } } },
  };
  const event = { widget: "options", action: "choose" };
  assert.equal(
    stampedState(registry, "lf-options", { ...event, kind: "action" })?.definition,
    current,
  );
  assert.equal(
    stampedState(registry, "lf-options", { ...event, kind: "report" }),
    null,
  );
  assert.equal(stampedState(registry, "lf-other", { ...event, kind: "action" }), null);
});

// A package's widget, whose tag Leaf knows nothing of: the words an undo gives back
// come from what its verbs declare, as the definition the action stands under says.
test("an action's words are where its verb declares them, whatever the widget", () => {
  const stands = (record, creates) => ({
    state: { origin: "lf-notes", unit: "widget", record, creates, decides: false },
  });
  const detail = { value: "The body typed.", tag: "t-1", label: "A tag typed." };
  // A body is the whole text the unit reads as; a created child's words are one item.
  assert.deepEqual(declaredWords({ detail, meaning: stands({ kind: "body" }, null) }), {
    text: "The body typed.",
    whole: true,
  });
  assert.deepEqual(
    declaredWords({
      detail,
      meaning: stands(null, { child: "lf-note-tag", words: "label" }),
    }),
    { text: "A tag typed.", whole: false },
  );
  // A verb that records a value, or that no definition stands behind, declares none.
  assert.equal(
    declaredWords({ detail, meaning: stands({ kind: "value", attr: "value" }, null) }),
    null,
  );
  assert.equal(declaredWords({ detail }), null);
});
