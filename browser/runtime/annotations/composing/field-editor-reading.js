/* Compiled from field-editor-reading.ts by build/typescript.mjs; edit that file. */ /* Markdown reading of a field's draft, and its block/list/container structure.
 *
 * A draft is read by the same renderer that will draw the sent message or edited body
 * (`lib/markdown.js`). A last line holding nothing past its quotes' `>`, its items'
 * markers and a task's box (`BARE`) is read holding a word so it stands in whichever
 * block the next typed words will join; nothing is placed in the word itself. Both the
 * live preview and the editing commands share this reading through CodeMirror's
 * `reading` StateField.
 */
import { StateField } from "/vendor/codemirror.esm.js";
import { LEAF } from "../../lib/markdown-dialect.js";
import { placedMarkdownTokens, isBlockPlacement } from "../../lib/markdown.js";












export const indentation = (text        ) =>
  text.length - text.replace(/^[ \t]*/, "").length;
export const trailingIndentation = (text        ) =>
  text.length - text.replace(/[ \t]*$/, "").length;
// Whether a selection range reveals [from, to]: a collapsed caret touching the
// construct (including just after its closing delimiter when `inclusiveEnd` is set, so
// the user can delete what they see), or a non-empty highlight overlapping it without
// enclosing the whole construct.
export const reveals = (
  state             ,
  from        ,
  to        ,
  inclusiveEnd          = true,
) =>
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
const BARE = /^(?:[\s>]|(?:[-+*]|\d{1,9}[.)])[ \t](?:\[[ xX]\][ \t])?)*$/;
const read = (source        ) =>
  BARE.test(source.slice(source.lastIndexOf("\n") + 1))
    ? placedMarkdownTokens(`${source}x`).filter(
        ({ token, to }) => token.block || to <= source.length,
      )
    : placedMarkdownTokens(source);

// Columns of leading whitespace, a tab reaching the next multiple of four, as the
// renderer counts them.
export const columns = (text        ) => {
  let col = 0;
  for (const ch of text) col = ch === "\t" ? col + 4 - (col % 4) : col + 1;
  return col;
};

const ITEM = "list_item_open";
const LIST = /^(bullet|ordered)_list_open$/;

// Each list item's number in its list, null where the list is bulleted, and how many
// lists deep it stands. The parser places a list before its items.
export function listItems(placed              ) {
  const open                                        = [];
  const items = new Map                                                     ();
  for (const placement of placed) {
    while ((open.at(-1)?.to ?? Infinity) <= placement.from) open.pop();
    const { token, to } = placement;
    const list = open.at(-1);
    if (LIST.test(token.type))
      open.push({
        to,
        next:
          token.type === "ordered_list_open"
            ? Number(token.attrGet("start") ?? 1)
            : null,
      });
    else if (token.type === ITEM && list) {
      items.set(placement, { number: list.next, depth: open.length });
      if (list.next !== null) list.next++;
    }
  }
  return items;
}

// A list item's reading takes in the blank lines after its blocks, but unindented blank
// lines stand outside it while lines carrying its indent (such as a pending Shift+Enter
// continuation or empty second paragraph) stay inside: it ends after its last block (or
// marker line) and any trailing lines indented to its content column.
export function itemEnd(placed              , item           , doc      ) {
  let end = Math.max(
    ...placed
      .filter(
        ({ token, from, to }) =>
          token.block && !LIST.test(token.type) && from >= item.from && to <= item.to,
      )
      .map((b) => (b.token.type === ITEM ? b.from + 1 : b.to)),
  );
  const limit = Math.min(item.to, doc.length);
  const required = placed
    .filter(
      (c)                     =>
        isBlockPlacement(c, "list_item_open") &&
        c.token.level <= item.token.level &&
        c.from <= item.from &&
        item.to <= c.to,
    )
    .reduce((sum, c) => sum + c.token.lfSource.indent, 0);
  const outerQuotes = placed.filter(
    (c)                      =>
      isBlockPlacement(c, "blockquote_open") &&
      c.token.level < item.token.level &&
      c.from <= item.from &&
      item.to <= c.to,
  );
  eachLine(doc, end, limit, (line) => {
    const start = opened(line, outerQuotes);
    const rest = doc.sliceString(start, line.to);
    if (columns(rest.slice(0, indentation(rest))) >= required)
      end = Math.min(item.to, line.to + 1);
  });
  return end;
}

// A code block's lines as its reading holds them, and the number of the source line
// holding the first: the line after a fence's own, or the fence's own where words stand
// on it (lib/markdown.js, `fence_words`).
export function codeRows(state             , c             ) {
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
  doc      ,
  from        ,
  to        ,
  each                      ,
) {
  for (let at = from; at < to;) {
    const current = doc.lineAt(at);
    each(current);
    at = current.to + 1;
  }
}

export const container = (c           )                          =>
  isBlockPlacement(c, "blockquote_open") || isBlockPlacement(c, "list_item_open");
export const item = (c                       )                     =>
  c !== undefined && isBlockPlacement(c, "list_item_open");
// Whether a quote or list item, as the renderer reads it, holds a line (`itemEnd`).
// An item ends at its parsed end or before, so one ending earlier needs no reading of
// its end, which scans the draft.
export const holding =
  (doc      , placed              , line      ) => (c           ) =>
    c.from <= line.from &&
    line.from < c.to &&
    (!item(c) || line.from < itemEnd(placed, c, doc));
export const markerOn = (c                    , l      ) =>
  c.markers.find(([a]) => a >= l.from && a <= l.to);
// Where the markers that open a line end.
export const opened = (l      , among                      ) =>
  Math.max(l.from, ...among.map((c) => markerOn(c, l)?.[1] ?? l.from));
// A line a container holds without its marker carries the quote's `>`, or the item's
// indent.
export const carried = (c                    ) =>
  isBlockPlacement(c, "blockquote_open") ? "> " : " ".repeat(c.token.lfSource.indent);
export const carriedLine = (containers                      ) =>
  `\n${containers.map(carried).join("")}`;

// The number of the last line a block holds: the draft's last where the block takes in
// the word the field reads a bare last line as holding (`read`).
export const lastLine = (state             , block           ) =>
  block.to > state.doc.length
    ? state.doc.lines
    : state.doc.lineAt(Math.max(block.from, block.to - 1)).number;

// The source an inline token's words show from and to: a code span's between the
// padding its reading strips, and a text's past the backslash of an escape opening it.
export function shownSpan(state             , c           )                   {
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
  state             ,
  c           ,
  l      ,
  containers                      ,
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
const readField = (state             ) => ({ placed: read(state.doc.toString()) });
export const reading = StateField.define({
  create: readField,
  update: (value, tr) => (tr.docChanged ? readField(tr.state) : value),
});

// Whether a paragraph shows the spaces its source holds, those starting a line
// included: a message's or a body's own paragraphs do (rendered.css, `.lf-msg-text > p`;
// draft.css), and one in a list item or a quote doesn't.
export const showsSpaces = ({ type, level }       ) =>
  type === "paragraph_open" && level === 0;

// What a line holds as the field draws it: the quotes and list items holding it and
// where their markers end, the leaf block it stands in, and where its shown words start,
// past a heading's `#` and a task's box.
export function lineParts(state             , line      ) {
  const { placed } = state.field(reading);
  const containers = placed.filter(container).filter(holding(state.doc, placed, line));
  const block = placed.find(
    (c) => LEAF.test(c.token.type) && c.from <= line.from && line.from < c.to,
  );
  const markers = opened(line, containers);
  const heading = block && isBlockPlacement(block, "heading_open") ? block : null;
  let words = Math.max(markers, heading?.markers[0]?.[1] ?? markers);
  if (!block || !showsSpaces(block.token))
    words += indentation(state.sliceDoc(words, line.to));
  const box = placed.find(
    ({ token, from, to }) =>
      token.type === "html_inline" && from === words && to <= line.to,
  );
  if (box && containers.some((c) => item(c) && c.from >= line.from))
    words = box.to + indentation(state.sliceDoc(box.to, line.to));
  if (block?.token.type === "fence")
    words = codeStart(state, block, line, containers) ?? words;
  return { containers, markers, block, words };
}

// The fence that the line holding `at` stands in, as the preview reads the draft, and
// which of its own lines that line is, or null where none holds it.
export function codeAt(state             , at        ) {
  const { placed } = state.field(reading);
  const line = state.doc.lineAt(at);
  const holds = holding(state.doc, placed, line);
  const fence = placed.find((c) => c.token.type === "fence" && holds(c));
  if (!fence) return null;
  const markers = fence.markers ?? [];
  const [opening, closing] = markers.map(([a]) => a >= line.from && a <= line.to);
  const containers = placed.filter(container).filter(holds);
  return {
    line,
    fence,
    opening,
    closing,
    // No marks close it, and this line is the last it holds.
    open: markers.length < 2 && line.to + 1 >= fence.to,
    begin: carriedLine(containers),
    // The words on a line up to `to`, past its containers' markers.
    words: (l      , to         = l.to) =>
      state.sliceDoc(opened(l, containers), to).trim(),
  };
}
