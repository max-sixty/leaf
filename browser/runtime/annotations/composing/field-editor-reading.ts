/* Markdown reading of a field's draft, and its block/list/container structure.
 *
 * A draft is read by the same renderer that will draw the sent message or edited body
 * (`shared/markdown.js`). A last line holding nothing past its quotes' `>`, its items'
 * markers and a task's box (`BARE`) is read holding a word so it stands in whichever
 * block the next typed words will join; nothing is placed in the word itself. Both the
 * live preview and the editing commands share this reading through CodeMirror's
 * `reading` StateField.
 */
import { EditorView, Facet, StateEffect, StateField } from "/vendor/codemirror.esm.js";
import { leadingColumns } from "../../shared/code-hang.js";
import { LEAF } from "../../shared/markdown-dialect.js";
import { placedMarkdownTokens, isBlockPlacement } from "../../shared/markdown.js";
import type { EditorState, Line, Text, Transaction } from "@codemirror/state";
import type { Token } from "markdown-it";
import type { BlockPlacement, PlacedToken } from "../../shared/markdown.js";

/** What an editor's owner tells it that its source doesn't say. */
export type MarkdownEditorOptions = {
  /** The Markdown the source is read as: a message's or a body's (`renderMarkdown`), or a
   * Markdown file's, as GitHub renders one. */
  readonly markdown?: "message" | "github";
  /** The address to draw a picture from, for the one its source writes. */
  readonly picture?: (src: string) => string;
  /** Whether a link leaves the page, and so takes the mark drawn after one. */
  readonly leaves?: (href: string) => boolean;
};
export const options = Facet.define<
  MarkdownEditorOptions,
  Required<MarkdownEditorOptions>
>({
  combine: ([given]) => ({
    markdown: "message",
    picture: (src) => src,
    leaves: () => false,
    ...given,
  }),
});

/** Whether the source reads as a Markdown file, rather than as a message or a body. */
export const readsFile = (state: EditorState) =>
  state.facet(options).markdown === "github";

export type StateTarget = { state: EditorState; dispatch: (tr: Transaction) => void };
type PlacedTokens = ReturnType<typeof placedMarkdownTokens>;
export type Placement = PlacedToken;
type ItemPlacement = Placement &
  BlockPlacement["list_item_open"] & { token: Token & { type: "list_item_open" } };
type QuotePlacement = Placement &
  BlockPlacement["blockquote_open"] & { token: Token & { type: "blockquote_open" } };
export type ContainerPlacement = ItemPlacement | QuotePlacement;
export const indentation = (text: string) =>
  text.length - text.replace(/^[ \t]*/, "").length;
export const trailingIndentation = (text: string) =>
  text.length - text.replace(/[ \t]*$/, "").length;
const arrive = StateEffect.define<null>();
/** Whether the user has been in the editor yet. An editor that holds this shows no syntax
 * until they have, since its caret starts at the source's start. The text field holds none,
 * as it builds its editor when the user arrives. */
export const arrived = StateField.define({
  create: () => false,
  update: (was, tr) => was || tr.effects.some((effect) => effect.is(arrive)),
  provide: () =>
    EditorView.focusChangeEffect.of((_state, focusing) =>
      focusing ? arrive.of(null) : null,
    ),
});

// Whether a selection range reveals [from, to]: a collapsed caret touching the
// construct (including just after its closing delimiter when `inclusiveEnd` is set, so
// the user can delete what they see), or a non-empty highlight overlapping it without
// enclosing the whole construct.
export const reveals = (
  state: EditorState,
  from: number,
  to: number,
  inclusiveEnd: boolean = true,
) =>
  state.field(arrived, false) !== false &&
  state.selection.ranges.some((range) =>
    range.empty
      ? (inclusiveEnd ? range.from <= to : range.from < to) && range.to >= from
      : range.from < to && range.to > from && !(range.from <= from && range.to >= to),
  );

// The draft as the renderer reads it, placed. A last line holding nothing past its
// quotes' `>`, its items' markers and a task's box (`BARE`) is where the next words will
// be typed, so it is read holding a word, and stands in whichever block those words
// will join, as a line of an open fence's code, and not in a list the line only trails;
// a block that takes it ends past the draft. Nothing is placed in the word itself.
export const BARE = /^(?:[\s>]|(?:[-+*]|\d{1,9}[.)])[ \t](?:\[[ xX]\][ \t])?)*$/;
const read = (source: string, file: null | undefined) => {
  const last = source.slice(source.lastIndexOf("\n") + 1);
  if (!BARE.test(last)) return placedMarkdownTokens(source, file);
  // In a Markdown file an empty line ends the blocks above it, except for an open fence.
  // Words typed on a file's last line may join the block above, as a table's next row
  // does, but most files end with an empty one, which is no row.
  if (file === null && !last) {
    const placed = placedMarkdownTokens(source, file);
    const block = placed.findLast(({ token }) => token.block);
    if (block?.token.type !== "fence" || (block.markers ?? []).length > 1)
      return placed;
  }
  return placedMarkdownTokens(`${source}x`, file).filter(
    ({ token, to }) => token.block || to <= source.length,
  );
};

const LIST = /^(bullet|ordered)_list_open$/;

/** A list item as the field draws it: its number in its list, null where the list is
 * bulleted, how many lists deep it stands, and where it ends. */
type ItemReading = { number: number | null; depth: number; end: number };

// Each list item's reading. The renderer ends an item after the blank lines below its
// blocks. Here an unindented blank line stands outside it, while lines carrying its indent
// (such as a pending Shift+Enter continuation or empty second paragraph) stay inside: it
// ends after its last block (or marker line) and any trailing lines indented to its
// content column. One pass over the draft's blocks reads every item, since a long draft's
// items are read again on each key.
function readItems(placed: PlacedTokens, doc: Text) {
  const items = new Map<Placement, ItemReading>();
  // The quotes, lists and items open around a block, outermost first, a list with the
  // number its next item takes.
  const open: { block: Placement; next: number | null }[] = [];
  const close = () => {
    const { block } = open.pop()!;
    const reading = items.get(block);
    if (!reading || !item(block)) return;
    const around = open.map((holder) => holder.block);
    const quotes = around.filter((c) => isBlockPlacement(c, "blockquote_open"));
    const indent = [...around.filter(item), block].reduce(
      (sum, c) => sum + c.token.lfSource.indent,
      0,
    );
    eachLine(doc, reading.end, Math.min(block.to, doc.length), (line) => {
      // The renderer counts a tab as reaching the next multiple of four.
      if (leadingColumns(doc.sliceString(opened(line, quotes), line.to), 4) >= indent)
        reading.end = Math.min(block.to, line.to + 1);
    });
  };
  for (const block of placed) {
    const { token, from, to } = block;
    if (!token.block) continue;
    while (open.length && open.at(-1)!.block.token.level >= token.level) close();
    if (LIST.test(token.type)) {
      const ordered = token.type === "ordered_list_open";
      open.push({ block, next: ordered ? Number(token.attrGet("start") ?? 1) : null });
      continue;
    }
    const end = item(block) ? from + 1 : to;
    for (const holder of open) {
      const reading = items.get(holder.block);
      if (reading) reading.end = Math.max(reading.end, end);
    }
    if (item(block)) {
      const list = open.at(-1)!;
      const depth = open.filter((holder) => LIST.test(holder.block.token.type)).length;
      items.set(block, { number: list.next, depth, end });
      if (list.next !== null) list.next++;
    }
    if (container(block)) open.push({ block, next: null });
  }
  while (open.length) close();
  return items;
}

// A code block's lines as its reading holds them, and the number of the source line
// holding the first: the line after a fence's own, or the fence's own where words stand
// on it (shared/markdown.js, `fence_words`).
export function codeRows(state: EditorState, c: PlacedToken) {
  const markers = c.markers ?? [];
  const opening = state.doc.lineAt(c.from);
  const inline = markers.length > 0 && (markers[0]?.[1] ?? 0) < opening.to;
  const body = c.token.content.split("\n");
  if (body.at(-1) === "") body.pop();
  return {
    body,
    opening,
    inline,
    first: opening.number + (markers.length && !inline ? 1 : 0),
  };
}

// Calls `each` with every line of `doc` that holds a position from `from` up to `to`.
export function eachLine(
  doc: Text,
  from: number,
  to: number,
  each: (line: Line) => void,
) {
  for (let at = from; at < to;) {
    const current = doc.lineAt(at);
    each(current);
    at = current.to + 1;
  }
}

export const container = (c: Placement): c is ContainerPlacement =>
  isBlockPlacement(c, "blockquote_open") || isBlockPlacement(c, "list_item_open");
export const item = (c: Placement | undefined): c is ItemPlacement =>
  c !== undefined && isBlockPlacement(c, "list_item_open");
// Whether a quote or list item, as the field reads it (`readItems`), holds a line.
const holding = (items: Reading["items"], line: Line) => (c: Placement) =>
  c.from <= line.from && line.from < (items.get(c)?.end ?? c.to);
export const markerOn = (c: ContainerPlacement, l: Line) =>
  c.markers.find(([a]) => a >= l.from && a <= l.to);
// Where the markers that open a line end.
const opened = (l: Line, among: ContainerPlacement[]) =>
  Math.max(l.from, ...among.map((c) => markerOn(c, l)?.[1] ?? l.from));
// A line a container holds without its marker carries the quote's `>`, or the item's
// indent.
export const carried = (c: ContainerPlacement) =>
  isBlockPlacement(c, "blockquote_open") ? "> " : " ".repeat(c.token.lfSource.indent);
export const carriedLine = (containers: ContainerPlacement[]) =>
  `\n${containers.map(carried).join("")}`;

// The number of the last line a block holds: the draft's last where the block takes in
// the word the field reads a bare last line as holding (`read`).
export const lastLine = (state: EditorState, block: Placement) =>
  block.to > state.doc.length
    ? state.doc.lines
    : state.doc.lineAt(Math.max(block.from, block.to - 1)).number;

// The source an inline token's words show from and to: a code span's between the
// padding its reading strips, and a text's past the backslash of an escape opening it.
export function shownSpan(state: EditorState, c: Placement): [number, number] {
  const { token } = c;
  if (token.type === "code_inline") {
    const at = state.sliceDoc(c.from, c.to).indexOf(token.content, token.markup.length);
    const start = c.from + (at < 0 ? token.markup.length : at);
    return [start, at < 0 ? c.to - token.markup.length : start + token.content.length];
  }
  if (token.nesting === 1) return c.content ?? [c.from, c.from];
  const [escape] = c.spelled ?? [];
  if (
    escape?.[0] === c.from &&
    state.sliceDoc(escape[0], escape[1]).endsWith(escape[2])
  )
    return [escape[1] - escape[2].length, c.to];
  return [c.from, c.to];
}

// Where a fence's line shows its code from, past its containers' markers and the
// indent the code's reading drops (`decorate`); null for the fence's own line.
function codeStart(
  state: EditorState,
  c: Placement,
  l: Line,
  containers: ContainerPlacement[],
) {
  const { body, opening, inline, first } = codeRows(state, c);
  const kept = body[l.number - first];
  if (kept === undefined) return null;
  const start =
    inline && l.number === opening.number
      ? (c.markers?.[0]?.[1] ?? l.from)
      : opened(l, containers);
  const lead = indentation(state.sliceDoc(start, l.to));
  return start + lead - Math.min(lead, indentation(kept));
}

// The words as the renderer that will draw them reads them (`read`). Taken again when
// the words change. The preview and the keys read it from the state.
const readField = (state: EditorState) => {
  const { doc } = state;
  const placed = read(doc.toString(), readsFile(state) ? null : undefined);
  return { placed, items: readItems(placed, doc) };
};
export type Reading = ReturnType<typeof readField>;
export const reading = StateField.define({
  create: readField,
  update: (value, tr) =>
    tr.docChanged || readsFile(tr.state) !== readsFile(tr.startState)
      ? readField(tr.state)
      : value,
});

// Whether a paragraph shows the spaces its source holds, those starting a line
// included: a message's or a body's own paragraphs do (rendered.css, `.lf-msg-text > p`;
// draft.css), and one in a list item, a quote or a Markdown file doesn't.
export const showsSpaces = (state: EditorState, { type, level }: Token) =>
  type === "paragraph_open" && level === 0 && !readsFile(state);

// Whether an inline token is a task item's box, which the parser writes as HTML in place
// of the brackets. A Markdown file's own tags are HTML too.
export const taskBox = (state: EditorState, { token, from }: Placement) =>
  token.type === "html_inline" && state.sliceDoc(from, from + 1) === "[";

// What a line holds as the field draws it: the quotes and list items holding it and
// where their markers end, the leaf block it stands in, and where its shown words start,
// past a heading's `#` and a task's box.
export function lineParts(state: EditorState, line: Line) {
  const { placed, items } = state.field(reading);
  const containers = placed.filter(container).filter(holding(items, line));
  const block = placed.find(
    (c) => LEAF.test(c.token.type) && c.from <= line.from && line.from < c.to,
  );
  const markers = opened(line, containers);
  const heading = block && isBlockPlacement(block, "heading_open") ? block : null;
  // A heading's `#` opens its line, and a line of `=` or `-` under its words is no part
  // of theirs.
  const [hashes] = heading?.markers ?? [];
  let words = hashes && hashes[0] <= line.to ? Math.max(markers, hashes[1]) : markers;
  if (!block || !showsSpaces(state, block.token))
    words += indentation(state.sliceDoc(words, line.to));
  const box = placed.find(
    (c) => c.from === words && c.to <= line.to && taskBox(state, c),
  );
  if (box && containers.some((c) => item(c) && c.from >= line.from))
    words = box.to + indentation(state.sliceDoc(box.to, line.to));
  if (block?.token.type === "fence")
    words = codeStart(state, block, line, containers) ?? words;
  return { containers, markers, block, words };
}

// Whether the line holding `at` stands in a fence, as the preview reads the draft.
export function inFence(state: EditorState, at: number) {
  const { placed, items } = state.field(reading);
  const holds = holding(items, state.doc.lineAt(at));
  return placed.some((c) => c.token.type === "fence" && holds(c));
}
