/* The kernel registry's facts, as the browser reads them.

   The kernel registry beside this module holds the facts no layer changes. The server
   imports it, and so does the
   browser: a page runs the serving Leaf's runtime (server/serving/runtime.ts), and no
   layer can replace one of its files. A page's own `/registry.json` is its composed
   vocabulary (`registry.js`), and the runtime reads these facts here rather than
   there.

   Imported as a JSON module, the table is part of the module graph: it has arrived
   before any module here evaluates, so the pure folds read it synchronously. The
   joined runtime (`server/platform/join-runtime.ts`) holds this module's exports as
   literals rather than the whole table, so an export is a regular expression, a `Set`
   of JSON values or a JSON value. */
import kernel from "../kernel-registry.json" with { type: "json" };

const { collapse, blocks, context, phrasing, silent, closing, opening } =
  kernel.$passages;
// How a page turns into text (as in server/source/passages.ts): a run of these
// characters is one space, each of these tags is one block, and an anchor starts with
// this much context on each side of its quote. Escaped, since a character class gives
// `]`, `\`, `^` and `-` meanings of their own.
// `COLLAPSE_CHARS` is that class's body, for a pattern that adds to the set.
export const COLLAPSE_CHARS = collapse
  .split("")
  .map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`)
  .join("");
export const COLLAPSE = new RegExp(`[${COLLAPSE_CHARS}]+`, "g");
export const TEXT_BLOCK = blocks.join(",");
// The elements a line of words runs through (`$passages.phrasing`).
export const PHRASING = new Set(phrasing);
// The elements whose text is none of the page's words (`$passages.why-silent`).
export const SILENT = new Set(silent);
export const CONTEXT = context;
// The marks no shown space stands before (`CLOSING`) or after (`OPENING`) at an edge
// (`$passages.why-closing-and-opening`).
export const CLOSING = new Set(closing);
export const OPENING = new Set(opening);

// A widget's tag, which tells a widget declaration from an idiom selector.
export const WIDGET_NAME = new RegExp(`^${kernel.$names.widget}$`);

// The declared marks and the attribute each is painted as, which the runtime paints on
// a message it renders and reads by name.
const { description: _description, ...declaredMarks } = kernel.$marks;
type Mark = {
  attribute: string;
  message: boolean;
  authored?: string;
  presence?: boolean;
  role?: Record<string, string>;
};
export const marks: Record<keyof typeof declaredMarks, Mark> & Record<string, Mark> =
  declaredMarks;

const kinds = Object.entries(kernel.$events.kinds);
// The kinds said in a thread. `contract-types.ts` derives the matching type.
export const MESSAGE_KINDS = new Set(
  kinds.filter(([, kind]) => "message" in kind && kind.message).map(([name]) => name),
);

// The serving Leaf's page protocol
// (`server/source/layer-registry.md`, "Page protocol").
export const PAGE_PROTOCOL = kernel.$events.protocol;

// The schema admission holds a comment's drawing to, which bounds a draft
// (`annotations/composing/drawing-record.js`).
export const drawingSchema = kernel.$events.kinds.comment.record.properties.drawing;
// Where a comment cuts an item's label and words (`anchor.shown`). Words the user
// selected are kept whole.
export const SHOWN_WORDS =
  kernel.$events.kinds.comment.record.properties.anchor.properties.shown.properties
    .label.maxLength;

// Marks an anchored comment box's draft payload apart from a widget's own payload.
export const DRAFT_FORMAT = "leaf-draft";
