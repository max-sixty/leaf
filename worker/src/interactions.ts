/**
 * The edge's projection of a browser interaction batch into its log record.
 *
 * A batch is admitted by the schema the local server admits it by
 * (`interactionBatch`), so both doors take the same batches, and one that fails is
 * refused whole. The projection then redacts it: every field that schema leaves open
 * is `kept` only when it is valid, and otherwise dropped, so a record holds only
 * structural fields: event type, time, sequence, coordinates, element tags and
 * positions, node ids, command ids, bindings, and statuses. Authored ids and names,
 * typed or selected text, URL details, and unknown client fields never reach the log,
 * and a sample's capability and document identity are logged only as support handles.
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as SchemaTransformation from "effect/SchemaTransformation";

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
// `interaction-batch.schema.json`, whose JSON Schema is the one Python reads.
export const interactionBatch = Schema.Struct({
  session: Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/u)),
  entries: Schema.Array(
    Schema.StructWithRest(Schema.Struct(admittedFields), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});

const dropped = () => Effect.succeed(Option.none());

// A field the record keeps when it is valid; an invalid or absent one is omitted
// without refusing its entry.
function kept<S extends Schema.Codec<any, any, never, never>>(schema: S) {
  return Schema.optionalKey(schema).pipe(Schema.catchDecoding(dropped));
}

// A nested object whose every field is `kept`; omit it when every field was dropped.
function nonEmptyStruct<const Fields extends Schema.Struct.Fields>(fields: Fields) {
  return Schema.Struct(fields).check(Schema.isMinProperties(1));
}

// A field derived from the client's value, valid where `derive` returns a value
// matching `schema`.
function derived<A>(
  derive: (value: unknown) => A | null,
  schema: Schema.Codec<A, A, never, never>,
) {
  return Schema.Unknown.pipe(
    Schema.decodeTo(
      schema,
      SchemaTransformation.transformEffect<A, unknown>({
        decode: (value) => {
          const result = derive(value);
          return result === null
            ? Effect.fail(new SchemaIssue.InvalidValue())
            : Effect.succeed(result);
        },
        encode: Effect.succeed,
      }),
    ),
  );
}

// The first `length` valid items of an array.
function validItems<S extends Schema.Codec<any, any, never, never>>(
  item: S,
  length: number,
) {
  const decodeItem = Schema.decodeUnknownOption(item);
  return Schema.Array(Schema.Unknown).pipe(
    Schema.decodeTo(
      Schema.Array(Schema.toType(item)),
      SchemaTransformation.transform({
        decode: (values): readonly S["Type"][] =>
          values
            .flatMap((value) => {
              const parsed = decodeItem(value);
              return Option.isSome(parsed) ? [parsed.value] : [];
            })
            .slice(0, length),
        encode: (values) => values,
      }),
    ),
  );
}

function safeLocator(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // Client locators may embed authored ids and names. Keep only tag and structural
  // position; those identify page controls without copying arbitrary attribute text.
  const tag = /^([a-z][a-z0-9-]*)/.exec(value)?.[1];
  if (!tag) return null;
  const position = /:nth-of-type\(([1-9][0-9]{0,3})\)$/.exec(value)?.[1];
  return position ? `${tag}:nth-of-type(${position})` : tag;
}

export function sampleInteractionReference(page: unknown): string | null {
  if (
    typeof page !== "string" ||
    page.length > 4096 ||
    !/^(?:\/api\/samples\/[a-f0-9]{32}(?:~[a-f0-9]{64})?)+$/.test(page)
  )
    return null;
  return sessionReference(page.split("/").at(-1)!.split("~")[0]);
}

const token = (length: number) =>
  Schema.String.check(
    Schema.isPattern(new RegExp(`^[a-z][a-z0-9_-]{0,${length - 1}}$`, "u")),
  );
const locator = derived(safeLocator, Schema.String);
const nodeId = Schema.Int.check(Schema.isGreaterThan(0));
const httpStatus = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(100),
  Schema.isLessThanOrEqualTo(599),
);
const coordinates = Schema.Tuple([Schema.Finite, Schema.Finite]);

const entryFields = {
  ...admittedFields,
  trusted: kept(Schema.Boolean),
  target: kept(validItems(locator, 8)),
  nodes: kept(validItems(nodeId, 8)),
  control: kept(locator),
  controlNode: kept(nodeId),
  textBox: kept(Schema.Literal(true)),
  id: kept(Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/u))),
  binding: kept(
    Schema.String.check(
      Schema.isPattern(
        /^(?:(?:Mod|Alt|Shift|Control|Meta)\+){0,3}(?:[A-Za-z0-9]|Enter|Escape|Tab|Backspace|Delete|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Space|[?/.,])$/u,
      ),
    ),
  ),
  originalType: kept(token(100)),
  kind: kept(token(64)),
  status: kept(httpStatus),
  key: kept(
    Schema.Literals([
      "Alt",
      "Backspace",
      "Control",
      "Delete",
      "End",
      "Enter",
      "Escape",
      "Home",
      "Meta",
      "PageDown",
      "PageUp",
      "Shift",
      "Tab",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
    ]),
  ),
  repeat: kept(Schema.Boolean),
  modifiers: kept(validItems(Schema.Literals(["Alt", "Control", "Meta", "Shift"]), 4)),
  pointer: kept(
    nonEmptyStruct({
      id: kept(Schema.Finite),
      button: kept(Schema.Finite),
      buttons: kept(Schema.Finite),
      x: kept(Schema.Finite),
      y: kept(Schema.Finite),
      type: kept(Schema.Literals(["mouse", "pen", "touch"])),
    }),
  ),
  scroll: kept(coordinates),
  viewport: kept(coordinates),
  delta: kept(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])),
  checked: kept(Schema.Boolean),
  open: kept(Schema.Boolean),
  fullscreen: kept(Schema.NullOr(Schema.Struct({ target: locator, node: nodeId }))),
  bytes: kept(Schema.Int.check(Schema.isGreaterThan(0))),
  reason: kept(token(64)),
  // Event identities are generated by Leaf, never authored element identifiers.
  input_id: kept(Schema.String.check(Schema.isPattern(/^[a-f0-9]{8}$/u))),
  reply_id: kept(
    Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-f0-9]{8}$/u))),
  ),
  attempt: kept(Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/u))),
  presentation_kind: kept(
    Schema.Literals(["message_words", "working_words", "status_words"]),
  ),
  reply_kind: kept(Schema.Literals(["progress", "answer", "failure", "work"])),
  surface: kept(Schema.Literals(["panel", "margin", "page", "outlet"])),
  durationMs: kept(Schema.Finite),
  responseStatus: kept(Schema.Finite),
  transferSize: kept(Schema.Finite),
};

const sampleFields = {
  phase: kept(token(64)),
  reason: kept(token(64)),
  operation: kept(token(64)),
  host: kept(nodeId),
  revision: kept(nodeId),
  allocation: kept(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  elapsed: kept(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  // A sample's canonical page identity contains its native-request credential.
  // Use the same support-handle projection as cookies; never log the credential,
  // its routing suffix, or arbitrary authored template ids.
  sample: kept(Schema.NullOr(derived(sampleInteractionReference, Schema.String))),
  document: kept(
    Schema.NullOr(
      Schema.String.check(
        Schema.isPattern(
          /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u,
        ),
      ).pipe(
        Schema.decodeTo(
          Schema.String,
          SchemaTransformation.transform({
            decode: (document) => sessionReference(document.replaceAll("-", "")),
            encode: (value) => value,
          }),
        ),
      ),
    ),
  ),
  leafDocument: kept(
    Schema.NullOr(
      Schema.String.check(Schema.isPattern(/^[1-9][0-9]{0,15}$/u)).pipe(
        Schema.decodeTo(
          nodeId,
          SchemaTransformation.transform({
            decode: Number,
            encode: String,
          }),
        ),
      ),
    ),
  ),
  reloading: kept(Schema.Boolean),
  error: kept(
    nonEmptyStruct({
      name: kept(Schema.String.check(Schema.isPattern(/^[A-Z][A-Za-z0-9]{0,63}$/u))),
      status: kept(httpStatus),
    }),
  ),
};

// The record names a sample's projected identities as references.
const RENAMED: Record<string, string> = {
  sample: "sampleReference",
  document: "documentReference",
};

function renameFields(entry: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entry).map(([key, value]) => [RENAMED[key] ?? key, value]),
  );
}

const entrySchema = Schema.Union([
  Schema.Struct({ ...entryFields, type: Schema.Literal("sample"), ...sampleFields }),
  Schema.Struct(entryFields),
]);
const projection = Schema.Struct({
  session: Schema.String,
  entries: Schema.Array(entrySchema),
});

const decodeAdmittedBatch = Schema.decodeUnknownOption(interactionBatch, {
  onExcessProperty: "error",
});
const decodeProjection = Schema.decodeUnknownSync(projection);

export type InteractionProjection = {
  session: string;
  entries: Record<string, unknown>[];
};

// The batch as the edge logs it, or null when the batch is refused.
export function projectInteractionBatch(value: unknown): InteractionProjection | null {
  if (Option.isNone(decodeAdmittedBatch(value))) return null;
  const projected = decodeProjection(value);
  return {
    session: projected.session,
    entries: projected.entries.map(renameFields),
  };
}

// Whether the visitor focused a text box, which the runtime's interaction log marks
// with `textBox`. Whatever they type there is about to be a write.
export function startsTyping(batch: InteractionProjection): boolean {
  return batch.entries.some(
    (entry) => entry.type === "focusin" && entry.textBox === true,
  );
}
