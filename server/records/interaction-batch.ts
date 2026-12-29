/**
 * Canonical browser `/api/interaction` batch admission schema and safe-metadata
 * redaction filter, shared between the local server (`observations.ts`) and the
 * `leaf.page` Cloudflare Worker (`worker/src/interactions.ts`).
 *
 * Imports only `effect/Schema` and `interaction-batch.schema.json` so the Worker
 * bundle keeps only the used subpath with zero Node/Bun dependencies.
 */
import * as Schema from "effect/Schema";
import batchSchema from "./interaction-batch.schema.json";

// The fields every entry carries, which reach the record as the browser sent them.
const admittedFields = {
  observed_at: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
  ),
  monotonic_ms: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  visibility: Schema.Literals(["visible", "hidden"]),
  type: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,99}$/u)),
};

// `worker/test/interactions.test.ts` holds this schema to `interaction-batch.schema.json`.
export const interactionBatch = Schema.Struct({
  tab: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)),
  entries: Schema.Array(
    Schema.StructWithRest(Schema.Struct(admittedFields), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});

/** Validate one browser `/api/interaction` batch against `interactionBatch`. */
export const admitInteractionBatch = Schema.decodeUnknownResult(interactionBatch, {
  onExcessProperty: "error",
});

/** Required entry keys always carried verbatim into kept interaction records. */
export const INTERACTION_CARRIED: ReadonlyArray<string> =
  batchSchema.properties.entries.items.required;

// The subset of JSON Schema used by `interaction-batch.schema.json`'s `$defs.kept`.
type KeptSchema = {
  readonly type?: string | undefined;
  readonly pattern?: string | undefined;
  readonly items?: KeptSchema | undefined;
  readonly properties?: Readonly<Record<string, KeptSchema>> | undefined;
};

const filterKeptValue = (schema: KeptSchema | undefined, value: unknown): unknown => {
  if (schema === undefined) return undefined;
  if (Array.isArray(value)) {
    const items = value
      .map((item) => filterKeptValue(schema.items, item))
      .filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  if (value !== null && typeof value === "object") {
    const props = schema.properties;
    if (props === undefined) return undefined;
    const out: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(value)) {
      if (!Object.hasOwn(props, name)) continue;
      const kept = filterKeptValue(props[name], field);
      if (kept !== undefined) out[name] = kept;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  if (typeof value === "string") {
    return schema.pattern !== undefined
      ? new RegExp(schema.pattern, "u").exec(value)?.[0]
      : undefined;
  }
  return (typeof value === "boolean" || typeof value === "number") &&
    schema.type === typeof value
    ? value
    : undefined;
};

/** Filter one entry's open fields down to the safe metadata declared in `$defs.kept`. */
export const filterKept = (
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> =>
  (filterKeptValue(batchSchema.$defs.kept, values) as
    | Record<string, unknown>
    | undefined) ?? {};
