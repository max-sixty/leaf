/** `widgetVerbEntries` derives each package's `registry.d.ts` verb map from raw registry declarations, including
 * omitted defaults (`completeDeclarations`), scalar value records, cleared unrecorded
 * questions, and a tag with no verbs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { widgetVerbEntries } from "../../server/source/registry-types.ts";

test("widgetVerbEntries handles scalar shorthands and cleared questions", () => {
  const entries = widgetVerbEntries({
    $data: { contracts: {} },
    "lf-select": {
      description: "Scalar string shorthand",
      attributes: { properties: { value: { type: "string" } } },
      verbs: { pick: { record: { attr: "value" } } },
    },
    "lf-verdict": {
      description: "Enum value record question",
      question: "judge",
      attributes: { properties: { value: { enum: ["pass", "fail"] } } },
      verbs: { judge: { record: { attr: "value" } } },
    },
    "lf-confirm": {
      description: "Unrecorded question verb",
      question: "done",
      verbs: {
        done: {
          detail: {
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
          },
        },
      },
    },
    "lf-plain": { description: "No verbs" },
  });
  assert.deepEqual(entries, [
    [
      "lf-select",
      '{ "pick": { kind: "widget"; detail: { "value": string; } | { "value": null; }; action: { "value": string; } | { "value": null; }; }; }',
    ],
    [
      "lf-verdict",
      '{ "judge": { kind: "widget"; detail: { "value": "pass" | "fail"; } | { "value": null; }; action: { "value": "pass" | "fail"; } | { "value": null; }; }; }',
    ],
    [
      "lf-confirm",
      '{ "done": { kind: "widget"; detail: Partial<{ "ok": boolean; }> | { "value": null; }; action: { "ok": boolean; } | { "value": null; }; }; }',
    ],
    ["lf-plain", "{}"],
  ]);
});
