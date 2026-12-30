/** `protocolBreaks` refuses a schema change to events, `layer.json`, or `drafts.json` at
 * the same protocol, and passes one that moves the protocol or changes only annotations
 * (`protocol.ts`). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { protocolBreaks } from "./protocol.ts";

interface MutableSchema {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  pattern?: string;
  maxLength?: number;
  minItems?: number;
  items?: MutableSchema;
  properties?: Record<string, MutableSchema>;
  required?: string[];
  additionalProperties?: boolean;
  if?: MutableSchema;
  then?: MutableSchema;
  description?: string;
  [key: string]: unknown;
}

interface MutableBaseline {
  protocol: number;
  events: {
    ownership: Record<string, string[]>;
    kinds: Record<string, { record: MutableSchema }>;
  };
  layer: MutableSchema;
  drafts: MutableSchema;
}

const baseline: MutableBaseline = {
  protocol: 4,
  events: {
    ownership: { derived: [], browser_discard: ["id"] },
    kinds: {
      note: {
        record: {
          type: "object",
          properties: {
            kind: { const: "note" },
            id: { type: "string" },
            tone: { enum: ["plain", "loud"] },
            slug: { type: "string", pattern: "^[a-z]+$", maxLength: 40 },
          },
          required: ["kind", "id"],
          additionalProperties: false,
        },
      },
    },
  },
  layer: {
    type: "object",
    properties: {
      packages: { type: "array", items: { type: "string" } },
    },
    required: ["packages"],
    additionalProperties: false,
  },
  drafts: {
    type: "object",
    properties: {
      store: { type: "string" },
      version: { type: "integer" },
    },
    required: ["store", "version"],
    additionalProperties: false,
  },
};

function changed(
  edit: (schemas: MutableBaseline) => void,
  before: MutableBaseline = baseline,
): string[] {
  const current = structuredClone(before);
  edit(current);
  return protocolBreaks(before, current);
}
const none: string[] = [];
const refused = (...lines: string[]): string[] => lines;

const note = (schemas: MutableBaseline): Record<string, MutableSchema> => {
  const properties = schemas.events.kinds["note"]?.record.properties;
  assert.ok(properties);
  return properties;
};

test("at one protocol, every event record, layer.json, and drafts.json keep their schemas", () => {
  assert.deepEqual(
    changed(() => {}),
    none,
  );
  assert.deepEqual(
    changed((s) => {
      note(s)["slug"]!.maxLength = 60;
    }),
    refused("event note: the record changed"),
  );
  assert.deepEqual(
    changed((s) => {
      note(s)["extra"] = { type: "string" };
    }),
    refused("event note: the record changed"),
  );
  assert.deepEqual(
    changed((s) => {
      delete s.events.kinds["note"];
    }),
    refused("event note: the kind is gone"),
  );
  assert.deepEqual(
    changed((s) => {
      s.events.kinds["other"] = s.events.kinds["note"]!;
    }),
    refused("event other: the kind is new"),
  );
  assert.deepEqual(
    changed((s) => {
      s.events.ownership["derived"]!.push("at");
    }),
    refused("$events.ownership: changed"),
  );
  assert.deepEqual(
    changed((s) => {
      s.layer.properties!["extra"] = { type: "string" };
    }),
    refused("layer.json: the schema changed"),
  );
  assert.deepEqual(
    changed((s) => {
      s.drafts.properties!["extra"] = { type: "string" };
    }),
    refused("drafts.json: the schema changed"),
  );
});

test("a new protocol starts the comparison again", () => {
  assert.deepEqual(
    changed((s) => {
      s.protocol = 5;
      note(s)["slug"]!.maxLength = 20;
      s.layer.properties!["extra"] = { type: "string" };
      s.drafts.properties!["extra"] = { type: "string" };
    }),
    none,
  );
});

test("an annotation changes nothing, at any depth", () => {
  const conditional = structuredClone(baseline);
  Object.assign(conditional.layer, {
    if: { properties: { packages: { minItems: 1 } } },
    then: {
      properties: { count: { type: "integer" }, description: { type: "string" } },
    },
  });
  const then = (s: MutableBaseline): Record<string, MutableSchema> => {
    const properties = s.layer.then?.properties;
    assert.ok(properties);
    return properties;
  };
  assert.deepEqual(
    changed((s) => {
      then(s)["count"]!.description = "Package count";
    }, conditional),
    none,
  );
  // A field named like an annotation is still a field.
  assert.deepEqual(
    changed((s) => {
      then(s)["description"]!.type = "integer";
    }, conditional),
    refused("layer.json: the schema changed"),
  );
});
