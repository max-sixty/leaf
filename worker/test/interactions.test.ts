import { URL } from "node:url";
import { readFileSync } from "node:fs";

import * as JsonSchema from "effect/JsonSchema";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { interactionBatch } from "../src/interactions";

// Annotations say what a field means and constrain nothing either door checks.
const withoutDescriptions = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withoutDescriptions)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => key !== "description")
            .map(([key, field]) => [key, withoutDescriptions(field)]),
        )
      : value;

// Under `onExcessProperty: "error"`, `Schema.toJsonSchemaDocument` emits a
// `StructWithRest`'s open index signature as `allOf: [{ type: "object", additionalProperties: {} }]`,
// which means the same as an inline `additionalProperties: {}` in draft-2020-12.
const normalizeOpenObjects = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(normalizeOpenObjects);
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const entries = Object.entries(record).flatMap(([key, field]) => {
    if (
      key === "allOf" &&
      !("additionalProperties" in record) &&
      Array.isArray(field) &&
      field.length === 1 &&
      JSON.stringify(field[0]) === '{"type":"object","additionalProperties":{}}'
    ) {
      return [["additionalProperties", {}]];
    }
    return [[key, normalizeOpenObjects(field)]];
  });
  return Object.fromEntries(entries);
};

it("admits the batches the local server admits", () => {
  const declared = JSON.parse(
    readFileSync(
      new URL("../../src/leaf/log/interaction-batch.schema.json", import.meta.url),
      "utf8",
    ),
  );
  const generated = Schema.toJsonSchemaDocument(interactionBatch, {
    onExcessProperty: "error",
  });
  expect(generated.dialect).toBe("draft-2020-12");
  expect(generated.definitions).toEqual({});
  expect({
    $schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
    ...(normalizeOpenObjects(generated.schema) as Record<string, unknown>),
  }).toEqual(withoutDescriptions(declared));
});
