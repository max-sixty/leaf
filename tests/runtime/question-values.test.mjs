/* The Python fold generates these cases from authored markup and current state.
   The browser must publish the same typed values, including empty answers, custom
   actions withdrawn by undo, member-unit records and complete position maps. */
import assert from "node:assert/strict";
import test from "node:test";
import {
  foldProjection,
  foldWidgetStates,
  questionValue,
} from "/runtime/state/projection/model.js";

import { servedQuestionValues } from "../served.mjs";

const cases = servedQuestionValues();

for (const fixture of cases) {
  test(`Question value agrees with Python: ${fixture.name}`, () => {
    const authored = new Map([
      [
        "owner",
        {
          state: { set: fixture.authored },
          specs: new Map([["set", fixture.spec]]),
        },
      ],
    ]);
    const projection = {
      desired: new Map(fixture.entries.map((entry) => [entry.coordinate, entry])),
    };
    const widgets = foldWidgetStates(authored, projection);
    assert.deepEqual(
      questionValue(widgets.get("owner"), "set", fixture.answered),
      fixture.expected,
    );
  });
}

test("undoing the pick made since a revision restated the one before draws the markup", () => {
  const spec = { unit: "widget", record: { kind: "attribute", attr: "selected" } };
  const pick = (id, seq, value) => ({
    e: { id, seq, kind: "action", widget: "roof", verb: "choose", detail: { value } },
    coordinate: "roof",
    unit: "roof",
    spec,
    value,
    inForce: true,
  });
  const authored = new Map([
    [
      "roof",
      {
        specs: new Map([["choose", spec]]),
        state: { choose: { action: null, value: ["steel"], detail: {} } },
      },
    ],
  ]);
  const later = pick("later", 2, ["oak"]);
  const projection = foldProjection({
    entries: [pick("restated", 1, null), later],
    actionIds: ["later"],
    desiredIds: ["later"],
    pendingEntries: [
      { kind: "undo", e: { id: "undo" }, coordinate: "roof", target: later },
    ],
  });
  const { choose } = foldWidgetStates(authored, projection).get("roof").state;
  assert.deepEqual([choose.action, choose.value], [null, ["steel"]]);
});
