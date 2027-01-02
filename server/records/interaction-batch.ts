/**
 * Canonical browser `/api/interaction` batch admission schema and safe-metadata
 * redaction filter, shared between the local server (`observations.ts`), the
 * `leaf.page` Cloudflare Worker (`worker/src/interactions.ts`), and the data-structure
 * reference (`dev/ts/lib/docs.ts`).
 *
 * Imports only `effect/Schema` and `interaction-batch.schema.json` so the Worker
 * bundle keeps only the used subpath with zero Node/Bun dependencies.
 */
import * as Schema from "effect/Schema";
import keptSchema from "./interaction-batch.schema.json";

// The fields every entry carries, which reach the record as the browser sent them.
const admittedFields = {
  observed_at: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
  ).annotate({
    description: "The tab's wall clock, as `Date.prototype.toISOString` writes it.",
  }),
  monotonic_ms: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
    description: "The document's monotonic clock (`performance.now`).",
  }),
  sequence: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
    description: "The observation's place among its tab's observations, from 1.",
  }),
  visibility: Schema.Literals(["visible", "hidden"]).annotate({
    description: "The document's `visibilityState` when it observed the entry.",
  }),
  type: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,99}$/u)).annotate({
    description: "What was observed, such as a DOM event's type.",
  }),
};

export const interactionBatch = Schema.Struct({
  tab: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)).annotate({
    description:
      "The tab's id, the runtime's one random identifier (`runtime/base/ids.js`).",
  }),
  entries: Schema.Array(
    Schema.StructWithRest(Schema.Struct(admittedFields), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  )
    .check(Schema.isMinLength(1), Schema.isMaxLength(100))
    .annotate({
      description: "The observations, each numbered by `sequence`.",
    }),
}).annotate({
  description:
    "A batch of browser interaction observations as both doors admit it: the local server's `/api/interaction` and leaf.page's Worker. A batch that fails is refused whole. An entry's other fields stay open, and `server/records/interaction-batch.schema.json` lists which of them a record holds.",
});

/** Validate one browser `/api/interaction` batch against `interactionBatch`. */
export const admitInteractionBatch = Schema.decodeUnknownResult(interactionBatch, {
  onExcessProperty: "error",
});

/** Required entry keys always carried verbatim into kept interaction records. */
export const INTERACTION_CARRIED: ReadonlyArray<string> = Object.keys(admittedFields);

// The subset of JSON Schema used by `interaction-batch.schema.json`.
type KeptSchema = {
  readonly type?: string | undefined;
  readonly pattern?: string | undefined;
  readonly items?: KeptSchema | undefined;
  readonly properties?: Readonly<Record<string, KeptSchema>> | undefined;
};

const filterKeptValue = (schema: KeptSchema | undefined, value: unknown): unknown => {
  if (Array.isArray(value)) {
    const items = value
      .map((item) => filterKeptValue(schema?.items, item))
      .filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value !== null && typeof value === "object") {
    const fields = Object.entries(value)
      .map(
        ([name, field]) =>
          [name, filterKeptValue(schema?.properties?.[name], field)] as const,
      )
      .filter(([, field]) => field !== undefined);
    return fields.length ? Object.fromEntries(fields) : undefined;
  }
  if (typeof value === "string")
    return schema?.pattern
      ? new RegExp(schema.pattern, "u").exec(value)?.[0]
      : undefined;
  return schema?.type === typeof value ? value : undefined;
};

/** Filter one entry's open fields down to the safe metadata declared in `interaction-batch.schema.json`. */
export const filterKept = (
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> =>
  (filterKeptValue(keptSchema, values) as Record<string, unknown> | undefined) ?? {};
