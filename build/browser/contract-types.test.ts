/** `widgetVerbEntries` derives `WidgetVerbs` from raw registry declarations, including
 * omitted defaults (`completeDeclarations`), scalar value records, cleared unrecorded
 * questions, and recorded verbs with `text: true` whose authored state has no `text` yet. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { widgetVerbEntries } from "./contract-types.ts";

test("widgetVerbEntries handles scalar shorthands, cleared questions, and text-bearing agent verbs", () => {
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
    "lf-worker": {
      description: "Agent value record with text",
      attributes: { properties: { status: { enum: ["idle", "done"] } } },
      verbs: {
        report: {
          writer: "agent",
          record: { attr: "status" },
          text: true,
        },
      },
    },
  });
  assert.deepEqual(entries, [
    '"lf-select": { "pick": { kind: "widget"; detail: CompleteUnion<{ "value": string; } | { "value": null; }>; }; };',
    '"lf-verdict": { "judge": { kind: "widget"; detail: CompleteUnion<{ "value": "pass" | "fail"; } | { "value": null; }>; }; };',
    '"lf-confirm": { "done": { kind: "widget"; detail: CompleteUnion<Partial<{ "ok": boolean; }> | { "value": null; }>; }; };',
    '"lf-worker": { "report": { kind: "widget"; detail: CompleteUnion<{ "value": "idle" | "done"; "text": string; } | { "value": "idle" | "done"; } | { "value": null; }>; }; };',
  ]);
});
