/**
 * The edge's projection of a browser interaction batch into its log record.
 *
 * A batch is admitted by the schema the local server admits it by
 * (`interactionBatch`), so both doors take the same batches, and one that fails is
 * refused whole. The record then holds what that schema's `kept` list names, as a
 * page's own trace does on a user's machine (`observation_log.kept`). A sample's
 * capability and document identity are logged only as support handles, and the user
 * agent is left to Cloudflare's own record of the request.
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import batchSchema from "../../server/records/interaction-batch.schema.json";
import { sessionReference } from "./routing";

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

// The batch the local server admits too: `test/interactions.test.ts` holds this to
// `interaction-batch.schema.json`, whose JSON Schema the local server reads.
export const interactionBatch = Schema.Struct({
  tab: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)),
  entries: Schema.Array(
    Schema.StructWithRest(Schema.Struct(admittedFields), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});

export function sampleInteractionReference(page: unknown): string | null {
  if (
    typeof page !== "string" ||
    page.length > 4096 ||
    !/^(?:\/api\/samples\/[a-f0-9]{32}(?:~[a-f0-9]{64})?)+$/.test(page)
  )
    return null;
  return sessionReference(page.split("/").at(-1)!.split("~")[0]);
}

// The part of JSON Schema that `kept` is written in.
type Kept = {
  type?: string;
  pattern?: string;
  items?: Kept;
  properties?: Record<string, Kept>;
};

// What `schema` holds of `value`, or undefined for nothing.
function kept(schema: Kept | undefined, value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value
      .map((item) => kept(schema?.items, item))
      .filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value !== null && typeof value === "object") {
    const fields = Object.entries(value)
      .map(([name, field]) => [name, kept(schema?.properties?.[name], field)])
      .filter(([, field]) => field !== undefined);
    return fields.length ? Object.fromEntries(fields) : undefined;
  }
  if (typeof value === "string")
    return schema?.pattern
      ? new RegExp(schema.pattern, "u").exec(value)?.[0]
      : undefined;
  return schema?.type === typeof value ? value : undefined;
}

const decodeAdmittedBatch = Schema.decodeUnknownOption(interactionBatch, {
  onExcessProperty: "error",
});

export type InteractionProjection = {
  tab: string;
  entries: Record<string, unknown>[];
};

// The batch as the edge logs it, or null when the batch is refused.
export function projectInteractionBatch(value: unknown): InteractionProjection | null {
  const admitted = decodeAdmittedBatch(value);
  if (Option.isNone(admitted)) return null;
  const { tab, entries } = admitted.value;
  return {
    tab,
    entries: entries.map(
      ({ observed_at, monotonic_ms, sequence, visibility, type, ...open }) => {
        const { sample, document, userAgent, ...held } = (kept(
          batchSchema.$defs.kept,
          open,
        ) ?? {}) as { sample?: string; document?: string; userAgent?: string };
        return {
          observed_at,
          monotonic_ms,
          sequence,
          visibility,
          type,
          ...held,
          ...(sample && { sampleReference: sampleInteractionReference(sample) }),
          ...(document && {
            documentReference: sessionReference(document.replaceAll("-", "")),
          }),
        };
      },
    ),
  };
}

// Whether the visitor focused a text box, which the runtime's interaction log marks
// with `textBox`. Whatever they type there is about to be a write.
export function startsTyping(batch: InteractionProjection): boolean {
  return batch.entries.some(
    (entry) => entry.type === "focusin" && entry.textBox === true,
  );
}
