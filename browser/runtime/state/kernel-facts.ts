/* The kernel registry's facts, as the browser reads them.

   The kernel registry beside this module holds the facts no layer changes. Python
   reads it from the serving Leaf's runtime (`leaf.source.registry.kernel`), and so does the
   browser: a page runs the serving Leaf's runtime (`runtime_selection`), and no layer
   can replace one of its files. A page's own `/registry.json` is its composed
   vocabulary (`registry.js`), and the runtime reads these facts here rather than
   there.

   Imported as a JSON module, the table is part of the module graph: it has arrived
   before any module here evaluates, so the pure folds read it synchronously. The
   kernel a prepared installation compiles holds this module's exports as literals
   rather than the whole table (`build/runtime-bundle.mjs`, `kernelFacts`), and records
   the table's hash, so a tree whose table differs serves the source modules, which
   read it here. */
import kernel from "../kernel-registry.json" with { type: "json" };

const { collapse, blocks, context, phrasing, closing, opening } = kernel.$passages;
// How a page turns into text (`leaf/source/passages.py`): a run of these characters is one
// space, each of these tags is one block, and an anchor starts with this much context
// on each side of its quote. Escaped, since a character class gives `]`, `\`, `^` and
// `-` meanings of their own.
// `COLLAPSE_CHARS` is that class's body, for a pattern that adds to the set.
export const COLLAPSE_CHARS = collapse
  .split("")
  .map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`)
  .join("");
export const COLLAPSE = new RegExp(`[${COLLAPSE_CHARS}]+`, "g");
export const TEXT_BLOCK = blocks.join(",");
// The elements a line of words runs through (`$passages.phrasing`).
export const PHRASING = new Set(phrasing);
export const CONTEXT = context;
// The marks no shown space stands before (`CLOSING`) or after (`OPENING`) at an edge
// (`$passages.why-closing-and-opening`).
export const CLOSING = new Set(closing);
export const OPENING = new Set(opening);

// A widget's tag, which tells a widget declaration from an idiom selector.
export const WIDGET_NAME = new RegExp(`^${kernel.$names.widget}$`);

// The native elements an attribute record takes as members (`$native-members`):
// each attribute HTML marks them with, and the tag and `type`s it marks.
const { description: _members, ...nativeMembers } = kernel["$native-members"];
export const NATIVE_MEMBERS: Record<string, { tag: string; type: readonly string[] }> =
  nativeMembers;

// The declared marks and the attribute each is painted as, which the runtime paints on
// a message it renders and reads by name.
const { description: _description, ...declaredMarks } = kernel.$marks;
type Mark = {
  attribute: string;
  message: boolean;
  authored?: string;
  authored_on?: string;
  presence?: boolean;
  role?: Record<string, string>;
};
export const marks: Record<keyof typeof declaredMarks, Mark> & Record<string, Mark> =
  declaredMarks;

const kinds = Object.entries(kernel.$events.kinds);
// The kinds said in a thread, and each widget kind with the side that writes the
// verb (`verbs`) it carries. `contract-types.mjs` derives the matching types.
export const MESSAGE_KINDS = new Set(
  kinds.filter(([, kind]) => "message" in kind && kind.message).map(([name]) => name),
);
export const VERB_WRITERS = Object.fromEntries(
  kinds.flatMap(([name, kind]) =>
    "verb_writer" in kind ? [[name, kind.verb_writer]] : [],
  ),
);

// The schema admission holds a comment's drawing to, which bounds a draft
// (`annotations/composing/drawing-record.js`).
export const drawingSchema = kernel.$events.kinds.comment.record.properties.drawing;

// The composer draft's format, named for the protocol at which its shape last
// changed, as `state.Record` names a record's.
export const DRAFT_FORMAT = `leaf-draft/${kernel.$events.draft.since}`;
