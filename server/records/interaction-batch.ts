/**
 * Canonical browser `/api/interaction` batch admission schema and safe-metadata
 * redaction filter, shared between the local server (`observations.ts`), the
 * `leaf.page` Cloudflare Worker (`worker/src/interactions.ts`), and the data-structure
 * reference (`dev/ts/lib/docs.ts`).
 *
 * Imports only `effect/Schema` and the import-free `page-paths.ts`, so the Worker bundle
 * keeps only the used subpath with zero Node/Bun dependencies.
 */
import * as Schema from "effect/Schema";
import { SAMPLE_ADDRESS_RE } from "../source/page-paths";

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
    "A batch of browser interaction observations as both doors admit it: the local server's `/api/interaction` and leaf.page's Worker. A batch that fails is refused whole. An entry's other fields stay open, and `KEPT` in `server/records/interaction-batch.ts` lists which of them a record holds.",
});

/** Validate one browser `/api/interaction` batch against `interactionBatch`. */
export const admitInteractionBatch = Schema.decodeUnknownResult(interactionBatch, {
  onExcessProperty: "error",
});

/** Required entry keys always carried verbatim into kept interaction records. */
export const INTERACTION_CARRIED: ReadonlyArray<string> = Object.keys(admittedFields);

type Kept = "boolean" | "number" | RegExp | [Kept] | { readonly [field: string]: Kept };

// An element's tag, which starts the browser's locator. The id and name after it are
// left out.
const TAG = /^[a-z][a-z0-9-]*/u;
const NAME = /^[a-z][a-z0-9_-]{0,63}$/u;

/**
 * What a record holds of an entry's open fields: the local server applies it unless the
 * user sets `full_trace`, and the Worker applies it to every batch. A record holds a
 * field only where this names it and the value has the shape given here, and a string
 * only as far as its pattern matches. So a field added to the browser's log stays out of
 * every record until it is listed here. List none that can hold what a person typed,
 * pasted or selected, or words from the page.
 */
const KEPT: Kept = {
  trusted: "boolean",
  target: [TAG],
  nodes: ["number"],
  control: TAG,
  controlNode: "number",
  textBox: "boolean",
  // A command's id.
  id: /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/u,
  // The keys that ran a command.
  binding:
    /^(?:(?:Mod|Alt|Shift|Control|Meta)\+){0,3}(?:[A-Za-z0-9]|Enter|Escape|Tab|Backspace|Delete|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Space|[?/.,])$/u,
  // A key that types nothing.
  key: /^(?:Alt|Backspace|Control|Delete|End|Enter|Escape|Home|Meta|PageDown|PageUp|Shift|Tab|Arrow(?:Down|Left|Right|Up))$/u,
  repeat: "boolean",
  modifiers: [/^(?:Alt|Control|Meta|Shift)$/u],
  pointer: {
    id: "number",
    button: "number",
    buttons: "number",
    x: "number",
    y: "number",
    type: /^(?:mouse|pen|touch)$/u,
  },
  scroll: ["number"],
  viewport: ["number"],
  delta: ["number"],
  checked: "boolean",
  open: "boolean",
  fullscreen: {
    target: TAG,
    node: "number",
  },
  // The browser, which also tells an agent's headless tab from a person's.
  userAgent: /^[ -~]{1,400}$/u,
  originalType: /^[a-z][a-z0-9_-]{0,99}$/u,
  bytes: "number",
  reason: NAME,
  kind: NAME,
  status: "number",
  attempt: /^(?:[a-f0-9]{32}){1,2}$/u,
  input_id: /^[A-Za-z0-9_-]{8,16}$/u,
  reply_id: /^[a-f0-9]{8}$/u,
  presentation_kind: NAME,
  reply_kind: NAME,
  surface: NAME,
  durationMs: "number",
  responseStatus: "number",
  transferSize: "number",
  phase: NAME,
  operation: NAME,
  host: "number",
  revision: "number",
  ms: "number",
  last_input_ms: "number",
  focused: "boolean",
  passages: [
    {
      // The digest of a passage's words (`valueDigest`), never the words.
      words: /^[0-9a-f]{16}$/u,
      ms: "number",
    },
  ],
  allocation: "number",
  elapsed: "number",
  // A sample's address, which the Worker logs only as a reference.
  sample: SAMPLE_ADDRESS_RE,
  // A sample's document, which the Worker logs only as a reference.
  document: /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u,
  leafDocument: /^[1-9][0-9]{0,15}$/u,
  reloading: "boolean",
  error: {
    name: /^[A-Z][A-Za-z0-9]{0,63}$/u,
    status: "number",
  },
};

const keep = (kept: Kept | undefined, value: unknown): unknown => {
  if (kept instanceof RegExp)
    return typeof value === "string" ? kept.exec(value)?.[0] : undefined;
  if (Array.isArray(kept)) {
    if (!Array.isArray(value)) return undefined;
    const items = value
      .map((item) => keep(kept[0], item))
      .filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (typeof kept !== "object") return kept === typeof value ? value : undefined;
  if (value === null || typeof value !== "object") return undefined;
  const fields = Object.entries(value)
    .filter(([name]) => Object.hasOwn(kept, name))
    .map(([name, field]) => [name, keep(kept[name], field)] as const)
    .filter(([, field]) => field !== undefined);
  return fields.length ? Object.fromEntries(fields) : undefined;
};

/** What a record holds of one entry's open fields (`KEPT`). */
export const filterKept = (
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> =>
  (keep(KEPT, values) as Record<string, unknown> | undefined) ?? {};
