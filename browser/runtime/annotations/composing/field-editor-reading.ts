/* Markdown reading of a field's draft, its block/list/container structure, and the
 * edit-preservation check (`keeps`, `escapedWhere`).
 *
 * A draft is read by the same renderer that will draw the sent message or edited body
 * (`lib/markdown.js`). A last line holding nothing past its quotes' `>`, its items'
 * markers and a task's box (`BARE`) is read holding a word so it stands in whichever
 * block the next typed words will join; nothing is placed in the word itself. Both the
 * live preview and the editing commands share this reading through CodeMirror's
 * `reading` StateField and `message` Facet.
 */
import {
  LEAF,
  markdownWords,
  placedMarkdownTokens,
  isBlockPlacement,
} from "../../lib/markdown.js";
import type {
  ChangeSet,
  EditorState,
  Line,
  Text,
  Transaction,
} from "@codemirror/state";
import type { Token } from "markdown-it";
import type { BlockPlacement, PlacedToken } from "../../lib/markdown.js";
import type * as CodeMirror from "/vendor/codemirror.esm.js";

export type StateTarget = { state: EditorState; dispatch: (tr: Transaction) => void };
export type PlacedTokens = ReturnType<typeof placedMarkdownTokens>;
export type Placement = PlacedToken;
export type ItemPlacement = Placement &
  BlockPlacement["list_item_open"] & { token: Token & { type: "list_item_open" } };
type QuotePlacement = Placement &
  BlockPlacement["blockquote_open"] & { token: Token & { type: "blockquote_open" } };
export type ContainerPlacement = ItemPlacement | QuotePlacement;
type ListReading = {
  placement: Placement;
  items: ListItem[];
  last: ItemPlacement;
  depth: number;
};
export type ListItem = ItemPlacement & {
  source: ItemPlacement;
  list: ListReading;
  number: number | null;
};

export const indentation = (text: string) =>
  text.length - text.replace(/^[ \t]*/, "").length;
export const trailingIndentation = (text: string) =>
  text.length - text.replace(/[ \t]*$/, "").length;
// A fenced or an indented code block; only a file reads indentation as code.
export const isCode = (token: Token) =>
  token.type === "fence" || token.type === "code_block";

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
  state.selection.ranges.some((range) =>
    range.empty
      ? (inclusiveEnd ? range.from <= to : range.from < to) && range.to >= from
      : range.from < to && range.to > from && !(range.from <= from && range.to >= to),
  );

// The draft as the renderer reads it, placed. A last line holding nothing past its
// quotes' `>`, its items' markers and a task's box (`BARE`) is where the next words will
// be typed, so it is read holding a word, and stands in whichever block those words
// will join, as a line of an open fence's code, or of a quote or list item they continue
// lazily, and not in a list the line only trails; a block that takes it ends past the
// draft. So a new nested item is an item from its marker on, though the message reads an
// empty one as words of the paragraph above it. Nothing is placed in the word itself.
// The last reading is kept, so a key that reads the draft it would leave, to choose its
// edit, and the field reading the draft the key leaves parse it once.
const BARE = /^(?:[\s>]|(?:[-+*]|\d{1,9}[.)])[ \t](?:\[[ xX]\][ \t])?)*$/;
const lastRead: { source: string | null; message: boolean; placed: PlacedTokens } = {
  source: null,
  message: false,
  placed: [],
};
/** @param message the reading (lib/markdown.js, `renderMarkdown`) */
const readSource = (source: string, message: boolean) => {
  if (lastRead.source === source && lastRead.message === message)
    return lastRead.placed;
  const placed = BARE.test(source.slice(source.lastIndexOf("\n") + 1))
    ? placedMarkdownTokens(`${source}x`, message).filter(
        ({ token, to }) => token.block || to <= source.length,
      )
    : placedMarkdownTokens(source, message);
  Object.assign(lastRead, { source, message, placed });
  return placed;
};
const read = (state: EditorState, message: boolean) =>
  readSource(state.doc.toString(), message);

// The characters a draft shows, whitespace aside, each with how often, in the reading
// `read` takes: a bare last line holds a word nothing shows yet. The last few drafts'
// are kept, as a key weighs each of its candidate edits against the draft before it,
// and the edit it makes is the draft the next key starts from.
const recentlyShown: {
  source: string;
  message: boolean;
  shown: Map<string, number>;
}[] = [];
const shownCharacters = (source: string, message: boolean) => {
  const kept = recentlyShown.find((r) => r.source === source && r.message === message);
  if (kept) return kept.shown;
  const word = BARE.test(source.slice(source.lastIndexOf("\n") + 1)) ? "\u2063" : "";
  const shown = counted(markdownWords(source + word, message).replace(/\u2063/g, ""));
  recentlyShown.unshift({ source, message, shown });
  recentlyShown.length = Math.min(recentlyShown.length, 4);
  return shown;
};
// The characters of `text`, whitespace aside, each with how often.
const counted = (text: string) => {
  const counts = new Map<string, number>();
  for (const ch of text.replace(/\s/g, "")) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  return counts;
};

// Columns of leading whitespace, a tab reaching the next multiple of four, as the
// renderer counts them.
export const columns = (text: string) => {
  let col = 0;
  for (const ch of text) col = ch === "\t" ? col + 4 - (col % 4) : col + 1;
  return col;
};

const ITEM = "list_item_open";
export const LIST = /^(bullet|ordered)_list_open$/;
const CONTAINER = /^(blockquote|bullet_list|ordered_list|list_item)_open$/;

// The parser places a list before its items. Build the ownership from each list's
// range and level once; consumers retain the containing list and its complete items.
export function readLists(placed: PlacedTokens) {
  const open: {
    placement: Placement;
    reading: ListReading | null;
    next: number | null;
    depth: number;
  }[] = [];
  const groups: ListReading[] = [];
  const items: ListItem[] = [];
  for (const placement of placed) {
    for (
      let last = open.at(-1);
      last && last.placement.to <= placement.from;
      last = open.at(-1)
    )
      open.pop();
    if (LIST.test(placement.token.type)) {
      open.push({
        placement,
        reading: null,
        depth: open.length + 1,
        next:
          placement.token.type === "ordered_list_open"
            ? Number(placement.token.attrGet("start") ?? 1)
            : null,
      });
    } else if (isBlockPlacement(placement, "list_item_open")) {
      const owner = open.at(-1);
      if (owner) {
        if (!owner.reading) {
          owner.reading = {
            placement: owner.placement,
            items: [],
            last: placement,
            depth: owner.depth,
          };
          groups.push(owner.reading);
        }
        const item = {
          ...placement,
          source: placement,
          list: owner.reading,
          number: owner.next,
        };
        owner.reading.items.push(item);
        owner.reading.last = placement;
        items.push(item);
        if (owner.next !== null) owner.next++;
      }
    }
  }
  return { groups, items };
}

// A list item's reading takes in the blank lines after its blocks, but unindented blank
// lines stand outside it while lines carrying its indent (such as a pending Shift+Enter
// continuation or empty second paragraph) stay inside: it ends after its last block (or
// marker line) and any trailing lines indented to its content column.
export function itemEnd(placed: PlacedTokens, item: Placement, doc: Text) {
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
      (c): c is ItemPlacement =>
        isBlockPlacement(c, "list_item_open") &&
        c.token.level <= item.token.level &&
        c.from <= item.from &&
        item.to <= c.to,
    )
    .reduce((sum, c) => sum + c.token.lfSource.indent, 0);
  const outerQuotes = placed.filter(
    (c): c is QuotePlacement =>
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

// The one edit that turns `was` into `put`, starting at `at` in the document: the run
// between their longest common prefix and the longest common suffix that doesn't
// overlap it.
export function differing(
  was: string,
  put: string,
  at: number = 0,
): { from: number; to: number; insert: string } {
  const most = Math.min(was.length, put.length);
  let head = 0;
  while (head < most && was[head] === put[head]) head++;
  let tail = 0;
  while (
    tail < most - head &&
    was[was.length - 1 - tail] === put[put.length - 1 - tail]
  )
    tail++;
  return {
    from: at + head,
    to: at + was.length - tail,
    insert: put.slice(head, put.length - tail),
  };
}

// Whether a line, by its number, is blank where it stands: it holds nothing but spaces,
// tabs and the `>` of the quotes around it, no block opens on it, and no paragraph,
// heading, table or code block covers it. So a blank line inside code is not blank, nor
// a `>` that code shows, nor a link's definition, which the parser keeps for itself.
export function blankLines(doc: Text, placed: PlacedTokens) {
  const taken = new Set<number>();
  const quotes = new Map<number, number>();
  for (const { token, from, to } of placed) {
    if (!token.block) continue;
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(Math.max(from, to - 1)).number;
    taken.add(first);
    if (token.type === "blockquote_open")
      for (let n = first; n <= last; n++) quotes.set(n, (quotes.get(n) ?? 0) + 1);
    if (CONTAINER.test(token.type)) continue;
    for (let n = first + 1; n <= last; n++) taken.add(n);
  }
  return (n: number) => {
    if (taken.has(n)) return false;
    let text = doc.line(n).text;
    for (let quote = quotes.get(n) ?? 0; quote > 0; quote--)
      text = text.replace(/^[ \t]*>/, "");
    return /^[ \t]*$/.test(text);
  };
}

// Whether the outermost block opening on [lineFrom, lineTo] in `placed` renders
// touching the block above (`data-lf-gap="0"`). Inner openers on the same line (such
// as a list's item) always record 0 (`lib/markdown.js`, `blank_lines`).
export const touchesAbove = (placed: PlacedTokens, lineFrom: number, lineTo: number) =>
  placed
    .find(({ token, from }) => token.block && from >= lineFrom && from <= lineTo)
    ?.token.attrGet("data-lf-gap") === "0";

// Whether a block starting at `at` on `line` in a file reading `placed` needs a blank
// line above it: either a leaf block above reaches into `at` (except keeping code in
// code when `inCode`), or when `checkTouch` is set its outermost opener renders
// touching the block above (`data-lf-gap="0"`).
export const crowdsAbove = (
  placed: PlacedTokens,
  line: Line,
  at: number,
  checkTouch: boolean = true,
  inCode: boolean = false,
) =>
  placed.some(
    ({ token, from, to }) =>
      LEAF.test(token.type) &&
      from < line.from &&
      to > at &&
      !(inCode && isCode(token)),
  ) ||
  (checkTouch && line.number > 1 && touchesAbove(placed, line.from, line.to));

export const container = (c: Placement): c is ContainerPlacement =>
  isBlockPlacement(c, "blockquote_open") || isBlockPlacement(c, "list_item_open");
export const item = (c: Placement | undefined): c is ItemPlacement =>
  c !== undefined && isBlockPlacement(c, "list_item_open");
// Whether a quote or list item, as the renderer reads it, holds a line (`itemEnd`).
// An item ends at its parsed end or before, so one ending earlier needs no reading of
// its end, which scans the draft.
export const holding =
  (doc: Text, placed: PlacedTokens, line: Line) => (c: Placement) =>
    c.from <= line.from &&
    line.from < c.to &&
    (!item(c) || line.from < itemEnd(placed, c, doc));
export const markerOn = (c: ContainerPlacement, l: Line) =>
  c.markers.find(([a]) => a >= l.from && a <= l.to);
// Where the markers that open a line end.
export const opened = (l: Line, among: ContainerPlacement[]) =>
  Math.max(l.from, ...among.map((c) => markerOn(c, l)?.[1] ?? l.from));
// A line a container holds without its marker carries the quote's `>`, or the item's
// indent.
export const carried = (c: ContainerPlacement) =>
  isBlockPlacement(c, "blockquote_open") ? "> " : " ".repeat(c.token.lfSource.indent);
export const carriedLine = (containers: ContainerPlacement[]) =>
  `\n${containers.map(carried).join("")}`;

// A join takes the continuation we write, keeping any whitespace past it.
export function endOfContinuation({ line, containers, markers }: LineParts) {
  const prefix = carriedLine(containers).slice(1);
  return line.text.startsWith(prefix) ? line.from + prefix.length : markers;
}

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

// The constructs an inline token's source holds, each as its start and end, the start
// and end of the words it shows, and whether no line break may stand inside it: an
// emphasis or a link, a code span or a picture, which may not, and each escape or
// entity in a text, which shows one character for several, its first.
export function constructsOf(
  state: EditorState,
  c: Placement,
): [number, number, number, number, boolean][] {
  if (c.token.nesting === 1) return [[c.from, c.to, ...shownSpan(state, c), false]];
  if (c.token.type === "code_inline" || c.token.type === "image")
    return [[c.from, c.to, ...shownSpan(state, c), true]];
  return (c.spelled ?? []).map(([a, b, shown]) =>
    state.sliceDoc(a, b).endsWith(shown)
      ? [a, b, b - shown.length, b, false]
      : [a, b, a, a + 1, false],
  );
}

// Where in `words` the first mark stands that could open a block, past a list's
// number, or null.
export const firstMark = (words: string) => {
  const mark = /^[ \t]*\d*[!-/:-@[-`{-~]/.exec(words);
  return mark ? mark[0].length - 1 : null;
};

// The ways to write a hard break, in the order an edit tries them against the whole
// draft: a backslash; one more, where a backslash ending the words before it would
// escape the break's; and two spaces, where a link's address would take the backslash.
export const BREAKS = ["\\", "\\\\", "  "];
// Whether the reading `read` breaks the line at the line break at `at`.
export const breaksAt = (read: Placement[], at: number) =>
  read.some(
    ({ token, from: a, to: b }) => token.type === "hardbreak" && a < at && at < b,
  );

// Where a code block's line shows its code from, past its containers' markers and the
// indent the code's reading drops (`decorate`), and whether it is the code's first or
// last line; null for a fence's own line.
function codeLine(
  state: EditorState,
  c: Placement,
  l: Line,
  containers: ContainerPlacement[],
) {
  const markers = c.markers ?? [];
  const { body, opening, inline, first } = codeRows(state, c);
  const kept = body[l.number - first];
  if (kept === undefined) return null;
  const start =
    inline && l.number === opening.number
      ? (markers[0]?.[1] ?? l.from)
      : opened(l, containers);
  const lead = indentation(state.sliceDoc(start, l.to));
  return {
    words: start + lead - Math.min(lead, indentation(kept)),
    first: l.number === first,
    last: l.number === first + body.length - 1,
  };
}

/** CodeMirror state for the draft's Markdown reading, line/block queries, and the
 * `keeps`/`escapedWhere` edit-preservation check. */
export function createFieldReading({
  Facet,
  StateField,
  ChangeSet: CmChangeSet,
}: typeof CodeMirror) {
  // Whether the field's words read as a message (`field.message()`), or as the Markdown
  // file a field editing a body in place shows (text-field.js, `file`).
  const message = Facet.define({ combine: (values) => values.every(Boolean) });
  // The words as the renderer that will draw them reads them (`read`), in the field's
  // reading. Taken again when the words change. The preview, Shift+Enter and the joints
  // read it from the state, where CodeMirror takes a replacement across a line break.
  const readField = (state: EditorState) => ({
    placed: read(state, state.facet(message)),
  });
  const reading = StateField.define({
    create: readField,
    update: (value, tr) => (tr.docChanged ? readField(tr.state) : value),
  });

  // Whether a paragraph shows the spaces its source holds, those starting a line
  // included: a message's own paragraphs do (rendered.css, `.lf-msg-text > p`), and one in
  // a list item or a quote, or in a file, doesn't.
  const showsSpaces = (state: EditorState, { type, level }: Token) =>
    state.facet(message) && type === "paragraph_open" && level === 0;

  // What a line holds as the field draws it: the quotes and list items holding it and
  // where their markers end, the leaf block it stands in and whether that block starts
  // on it, the innermost marker opening a block that starts on it, and where its shown
  // words start and end. A line holding only its block's marks, as a fence's does, is
  // marks, and a line in a container holding nothing past its markers is bare.
  function lineParts(state: EditorState, line: Line) {
    const { placed } = state.field(reading);
    const containers = placed
      .filter(container)
      .filter(holding(state.doc, placed, line));
    const block = placed.find(
      (c) => LEAF.test(c.token.type) && c.from <= line.from && line.from < c.to,
    );
    const markers = opened(line, containers);
    const code =
      block && isCode(block.token) ? codeLine(state, block, line, containers) : null;
    const startsHere = (c: Placement) =>
      state.doc.lineAt(c.from).number === line.number;
    const first = Boolean(block && (code ? code.first : startsHere(block)));
    let own = null as [number, number] | null;
    const consider = (range: [number, number] | undefined) => {
      if (range && (!own || range[0] > own[0])) own = range;
    };
    const innermost = containers.at(-1);
    for (const c of containers)
      if (
        startsHere(c) ||
        (block &&
          startsHere(block) &&
          c === innermost &&
          isBlockPlacement(c, "blockquote_open"))
      )
        consider(markerOn(c, line));
    // A heading's `#` opens its line. A setext heading's underline is a line of marks,
    // the marker that opens the heading though it stands below its words.
    const heading = block && isBlockPlacement(block, "heading_open") ? block : null;
    const marked = heading?.markers.find(([a]) => a >= line.from && a <= line.to);
    if (marked && first) consider(marked);
    let words = Math.max(markers, own?.[1] ?? line.from);
    if (!block || !showsSpaces(state, block.token))
      words += indentation(state.sliceDoc(words, line.to));
    if (heading && first && !marked) consider(heading.markers[0]);
    // A task's box opens the words of the item it starts.
    const box = placed.find(
      ({ token, from, to }) =>
        token.type === "html_inline" && from === words && to <= line.to,
    );
    if (box && containers.some((c) => item(c) && startsHere(c))) {
      consider([box.from, box.to]);
      words = box.to + indentation(state.sliceDoc(box.to, line.to));
    }
    if (code) {
      words = code.words;
      if (first && block?.token.type === "code_block") {
        const prefix = carriedLine(containers).slice(1);
        const codeStart = line.text.startsWith(prefix)
          ? Math.max(markers, line.from + prefix.length)
          : markers;
        if (codeStart < words) consider([codeStart, words]);
      }
    }
    // A hard break's backslash and a heading's closing marks end the line's words.
    let end = line.to;
    if (!code) {
      for (const { token, from } of placed)
        if (token.type === "hardbreak" && from >= words && from <= line.to)
          end = Math.min(end, from);
      const close = first ? heading?.markers[1] : null;
      if (close && close[0] < close[1] && close[0] >= words)
        end = Math.min(end, close[0]);
      end = Math.max(words, end - trailingIndentation(state.sliceDoc(words, end)));
    }
    return {
      line,
      containers,
      markers,
      block,
      first,
      own,
      words,
      end,
      code,
      // A line holding only its block's marks: a fence's, a rule's, a setext underline.
      marks: Boolean(
        block &&
        ((isCode(block.token) && !code) ||
          block.token.type === "hr" ||
          (marked && !first)),
      ),
      bare: containers.length > 0 && !state.sliceDoc(markers, line.to).trim(),
    };
  }

  // The hard break ending the line above `line`, from its backslash, or the spaces
  // that make one, into `line`. In a file reading, an empty mid-document line below a
  // line ending in two spaces also counts as a pending hard break when putting a word
  // on `line` parses those spaces as a hard break ending that paragraph. Rejects a line
  // whose word would merge into the block below or crowd a non-sibling block below, so
  // authored trailing spaces above a blank gap stay parted.
  function hardBreakBefore(state: EditorState, line: Line) {
    const active = state
      .field(reading)
      .placed.find(
        ({ token, from, to }) =>
          token.type === "hardbreak" && from < line.from && to >= line.from,
      );
    if (
      active ||
      state.facet(message) ||
      line.number <= 1 ||
      line.number >= state.doc.lines ||
      !/^[ \t>]*$/.test(line.text) ||
      !state.doc.line(line.number - 1).text.endsWith("  ")
    )
      return active;
    const probed = placedMarkdownTokens(
      `${state.doc.sliceString(0, line.to)}x${state.doc.sliceString(line.to)}`,
      false,
    );
    const found = probed.find(
      ({ token, from, to }) =>
        token.type === "hardbreak" && from < line.from && to >= line.from,
    );
    if (!found) return undefined;
    const para = probed.find(
      ({ token, from, to }) =>
        token.type === "paragraph_open" && from <= found.from && to > line.to,
    );
    if (!para || para.to > line.to + 2) return undefined;
    const next = state.doc.line(line.number + 1);
    if (
      touchesAbove(probed, next.from + 1, next.to + 1) &&
      !probed.some(
        ({ token, from, to }) =>
          LIST.test(token.type) && from <= found.from && to > next.from + 1,
      )
    )
      return undefined;
    return found;
  }

  // The code block, fenced or indented, that the line holding `at` stands in, as the
  // preview reads the draft, and which of its fence's lines that line is, or null where
  // no code holds it.
  function codeAt(state: EditorState, at: number) {
    const { placed } = state.field(reading);
    const line = state.doc.lineAt(at);
    const holds = holding(state.doc, placed, line);
    const fence = placed.find((c) => isCode(c.token) && holds(c));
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
      words: (l: Line, to: number = l.to) =>
        state.sliceDoc(opened(l, containers), to).trim(),
    };
  }

  // The lines next to `line`, upward or downward, past those the field shows blank: the
  // first that holds anything, null at the draft's end, and how many blank lines stand
  // between.
  function nextHolding(state: EditorState, line: Line, forward: boolean) {
    const blank = blankLines(state.doc, state.field(reading).placed);
    const step = forward ? 1 : -1;
    let n = line.number + step;
    while (n >= 1 && n <= state.doc.lines && blank(n)) n += step;
    const held = n >= 1 && n <= state.doc.lines ? state.doc.line(n) : null;
    return { held, between: Math.abs(n - line.number) - 1 };
  }

  // Whether the draft `changes` leave reads as before, apart from what the edit means to
  // change: the check every edit a key makes at the edge of a line's shown words passes
  // (`deleteAtEdge`, `escapedWhere`). A key proposes its candidate edits in order, and
  // the first that passes is made.
  // - The blocks beside the lines the changes touch read as they did: each block ending
  //   above the first of them, a list, quote or item as much as a paragraph, keeps its
  //   kind, depth and lines, and each ending below the last still ends there, of the
  //   same kind and depth. A block newly ending above or starting below them is allowed
  //   when it is what is left of a block that started above or ended below those lines,
  //   as when unwrapping an item or quote paragraph ends or splits its enclosing container
  //   or Delete joins a paragraph's first line to a heading above.
  // - The draft shows no character it didn't, except those the user put, `typed`, and
  //   those they spell, as `©` for `&copy;`.
  // - It shows each character it showed, except those the changes take from the source
  //   and don't put back, and except those typing hides, as a `)` typed after
  //   `[link](url` makes a link of them.
  // So an edit never turns markup into words, as a hard break left at a paragraph's end
  // shows as `\`, never takes a word, and never changes a block beyond the lines it
  // edits, as words that a paragraph above would take in, a `---` that the words above
  // would make a heading's underline, or two lists that a line between them kept apart.
  // A block's end past the draft's, where it takes in the word a bare last line is read
  // as holding (`read`), counts as the draft's end. Characters are counted, not matched
  // to their places in the source, so an edit that hides one `#` and shows another
  // passes, as Backspace at `# ▏# T` does.
  function keeps(state: EditorState, changes: ChangeSet, typed: string = "") {
    const doc = changes.apply(state.doc);
    const source = doc.toString();
    const inMessage = state.facet(message);
    let [startA, endA, startB, endB] = [Infinity, -1, Infinity, -1];
    let [taken, put] = ["", ""];
    changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      [startA, endA] = [Math.min(startA, fromA), Math.max(endA, toA)];
      [startB, endB] = [Math.min(startB, fromB), Math.max(endB, toB)];
      taken += state.sliceDoc(fromA, toA);
      put += inserted.toString();
    });
    if (endA < 0) return true;
    // Each block beside the lines from `from` to `to`, as its kind, depth and end, and
    // its start where it starts outside them: those ending above, those starting below,
    // and those starting above or ending below while reaching into the edited lines.
    const beside = (
      placed: Placement[],
      text: Text,
      from: number,
      to: number,
      place: (at: number) => number,
    ) => {
      const [first, last] = [text.lineAt(from).from, text.lineAt(to).to];
      const blank = blankLines(text, placed);
      const above: string[] = [];
      const starts: string[] = [];
      const below: string[] = [];
      const ends: string[] = [];
      for (const { token, from: a, to } of placed) {
        if (!(LEAF.test(token.type) || CONTAINER.test(token.type)) || a >= text.length)
          continue;
        // A list or quote ends at its last line that holds anything, though the parser
        // gives it the blank lines after (including blank lines inside outer quotes).
        let b = Math.min(to, text.length);
        while (b > a + 1 && blank(text.lineAt(b - 1).number))
          b = text.lineAt(b - 1).from;
        const kind = `${token.type} ${token.level} ${place(b)}`;
        if (b <= first) above.push(`${kind} ${a}`);
        else if (b > last + 1 && a > last) below.push(`${kind} ${place(a)}`);
        else {
          if (a < first) starts.push(`${token.type} ${token.level} ${a}`);
          if (b > last + 1) ends.push(kind);
        }
      }
      return { above, starts, below, ends };
    };
    const was = beside(state.field(reading).placed, state.doc, startA, endA, (at) =>
      at > endA ? changes.mapPos(at) : at,
    );
    const is = beside(readSource(source, inMessage), doc, startB, endB, (at) => at);
    const take = (list: string[], entry: string) => {
      const at = list.indexOf(entry);
      return at >= 0 && list.splice(at, 1).length > 0;
    };
    // A block ending above that didn't before is what is left of one that started there,
    // as when removing an item or quote marker ends or splits its enclosing container.
    for (const entry of is.above) {
      const [type, level, , start] = entry.split(" ");
      if (!take(was.above, entry) && !take(was.starts, `${type} ${level} ${start}`))
        return false;
    }
    // A block starting below that didn't is what is left of one that ended there.
    for (const entry of is.below)
      if (
        !take(was.below, entry) &&
        !take(was.ends, entry.slice(0, entry.lastIndexOf(" ")))
      )
        return false;
    // Joining a plain paragraph back into a list item above can reunite that list with
    // a matching list immediately below (`was.below`), keeping every item below intact.
    const takeBelow = (kind: string) => {
      const at = was.below.findIndex((e) => e.slice(0, e.lastIndexOf(" ")) === kind);
      return at >= 0 && was.below.splice(at, 1).length > 0;
    };
    for (const entry of is.ends)
      if (
        !take(was.ends, entry) &&
        !(LIST.test(entry.split(" ")[0] ?? "") && takeBelow(entry))
      )
        return false;
    if (was.above.length || was.below.length || was.ends.length) return false;
    const before = shownCharacters(state.doc.toString(), inMessage);
    const after = shownCharacters(source, inMessage);
    // The characters of source text and those it shows, as `©` for `&copy;`.
    const spelled = (text: string) => {
      const counts = counted(text);
      for (const [ch, n] of counted(markdownWords(text, inMessage)))
        counts.set(ch, Math.max(n, counts.get(ch) ?? 0));
      return counts;
    };
    const own = spelled(typed);
    // The word a bare last line is read as holding (`read`) can hide words the draft
    // itself shows, as a message's fence shows its one word as code until code follows
    // it, so a character counts as gained only where the draft as written didn't show it.
    let written: Map<string, number> | undefined;
    for (const [ch, n] of after) {
      if (n - (before.get(ch) ?? 0) <= (own.get(ch) ?? 0)) continue;
      written ??= counted(markdownWords(state.doc.toString(), inMessage));
      if (n - (written.get(ch) ?? 0) > (own.get(ch) ?? 0)) return false;
    }
    if (typed) return true;
    const gone = spelled(taken);
    const added = counted(put);
    for (const [ch, n] of before)
      if (
        n - (after.get(ch) ?? 0) >
        Math.max(0, (gone.get(ch) ?? 0) - (added.get(ch) ?? 0))
      )
        return false;
    return true;
  }

  // `changes`, or the same with a backslash before the first mark of the words that
  // start at `start` in the changed draft, whichever the draft reads as before under
  // (`keeps`, with `typed`) and `means` holds of, read whole, with where the backslash
  // goes in the changed draft; null where neither is. The backslash goes before the
  // mark of the block the words would open, as the `.` of `1.` or the `|` of a table's
  // row.
  function escapedWhere(
    state: EditorState,
    changes: ChangeSet,
    start: number,
    typed: string = "",
    means: (placed: Placement[], changes: ChangeSet) => boolean = () => true,
  ): { changes: ChangeSet; escape: number | null } | null {
    const holds = (c: ChangeSet) =>
      means(readSource(c.apply(state.doc).toString(), state.facet(message)), c) &&
      keeps(state, c, typed);
    if (holds(changes)) return { changes, escape: null };
    const doc = changes.apply(state.doc);
    const mark = firstMark(doc.sliceString(start, doc.lineAt(start).to));
    if (mark === null) return null;
    const escaped = changes.compose(
      CmChangeSet.of({ from: start + mark, insert: "\\" }, changes.newLength),
    );
    return holds(escaped) ? { changes: escaped, escape: start + mark } : null;
  }

  return {
    message,
    reading,
    showsSpaces,
    lineParts,
    hardBreakBefore,
    codeAt,
    nextHolding,
    keeps,
    escapedWhere,
  };
}

export type FieldReading = ReturnType<typeof createFieldReading>;
export type LineParts = ReturnType<FieldReading["lineParts"]>;
