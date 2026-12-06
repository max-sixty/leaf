/* Display face measurement, block-gap standing, and save-time gap normalization for
 * fields that edit Markdown in place.
 *
 * `readFaces` measures the computed type, margins, padding and insets of the display
 * element's blocks through a hidden sibling probe and emits CSS rules for the `.lf-face-*`,
 * `.lf-starts-*` and `.lf-ends-*` classes. `standBlocks` assigns those classes to the
 * editor's lines so each block and inter-block gap stands at the display's exact vertical
 * rhythm. `oneLinePerGap` collapses runs of blank lines between blocks back to the single
 * blank line the display draws as a gap whenever doing so preserves the rendered output.
 */
import { placedMarkdownTokens, renderMarkdown } from "../../lib/markdown.js";
import {
  CONTAINER,
  blankLines,
  eachLine,
  isCode,
  type PlacedTokens,
} from "./field-editor-reading.js";
import type { EditorState, Facet, Range } from "@codemirror/state";
import type { Decoration } from "@codemirror/view";
import type { Token } from "markdown-it";

type BlockFace = {
  type: string;
  start: number;
  end: number;
  padStart: number;
  padEnd: number;
  inset: string;
  indent: string;
};

// The elements the renderer sends each block as, in an order that stands each one
// between others, as a block inside a body stands.
const FACE_ELEMENTS = {
  p: () => document.createElement("p"),
  h1: () => document.createElement("h1"),
  h2: () => document.createElement("h2"),
  h3: () => document.createElement("h3"),
  h4: () => document.createElement("h4"),
  h5: () => document.createElement("h5"),
  h6: () => document.createElement("h6"),
  pre: () => document.createElement("pre"),
  blockquote: () => document.createElement("blockquote"),
  hr: () => document.createElement("hr"),
  table: () => document.createElement("table"),
  ul: () => document.createElement("ul"),
  ol: () => document.createElement("ol"),
  li: () => document.createElement("li"),
};
// The gap two blocks' margins leave between them, collapsed as the platform collapses
// adjoining margins, in px or as CSS over the two a gap line names (`standBlocks`).
const collapsed = (a: number, b: number) => Math.max(a, b, 0) + Math.min(a, b, 0);
const GAP =
  "calc(max(var(--lf-gap-end), var(--lf-gap-start), 0px) + " +
  "min(var(--lf-gap-end), var(--lf-gap-start), 0px))";

// The rules that draw each block in the face the cascade gives it in `display`, the
// element whose blocks the field's words are shown as: their type, and the margins and
// padding that set them apart from their neighbours. The probe is an empty copy of that
// element standing beside the field, in its place among its siblings, so the page's own
// rules, which skip Leaf's interface, and its density reach the probe's blocks as they
// reach the display's. A list's outer margins collapse with its first and last items'.
export function readFaces(field: HTMLElement, display: HTMLElement) {
  const probe = display.cloneNode(false);
  probe.removeAttribute("id");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position: absolute; visibility: hidden; inline-size: 0; display: block";
  const preNode = FACE_ELEMENTS.pre();
  const quoteNode = FACE_ELEMENTS.blockquote();
  // A table of a head row and a body row, three cells each, so the middle cells show
  // the padding between columns and the outer ones that at the table's edges.
  const tableNode = FACE_ELEMENTS.table();
  const headRow = tableNode.createTHead().insertRow();
  const bodyRow = tableNode.createTBody().insertRow();
  for (let i = 0; i < 3; i++) {
    headRow.append(document.createElement("th"));
    bodyRow.insertCell();
  }
  const liNode = FACE_ELEMENTS.li();
  const ulNode = FACE_ELEMENTS.ul();
  ulNode.append(FACE_ELEMENTS.li(), liNode);
  const nodes: [string, HTMLElement][] = [];
  probe.append(document.createElement("div"));
  for (const [tag, create] of Object.entries(FACE_ELEMENTS)) {
    if (tag === "li") continue;
    const node =
      tag === "pre"
        ? preNode
        : tag === "blockquote"
          ? quoteNode
          : tag === "table"
            ? tableNode
            : tag === "ul"
              ? ulNode
              : create();
    nodes.push([tag, node]);
    if (tag === "ul") nodes.push(["li", liNode]);
    probe.append(node);
  }
  probe.append(document.createElement("div"));
  field.after(probe);
  // Type the field already inherits stays inherited.
  const own = getComputedStyle(field);
  const TYPE = ["font-size", "line-height", "font-weight", "letter-spacing"];
  const readFace = (node: HTMLElement): BlockFace => {
    const style = getComputedStyle(node);
    const px = (value: string) => Number.parseFloat(value) || 0;
    return {
      type: TYPE.filter(
        (name) => style.getPropertyValue(name) !== own.getPropertyValue(name),
      )
        .map((name) => `${name}: ${style.getPropertyValue(name)}`)
        .join("; "),
      start: px(style.marginTop),
      end: px(style.marginBottom),
      padStart: px(style.paddingTop),
      padEnd: px(style.paddingBottom),
      inset: style.paddingInlineStart,
      indent: style.marginInlineStart,
    };
  };
  const li = readFace(liNode),
    pre = readFace(preNode),
    quote = readFace(quoteNode),
    table = readFace(tableNode);
  // A cell's type leaves out its line height, which the field keeps as the factor of
  // its size the sent table sets (text-field.js), since a computed height in pixels
  // would hold a code span in the cell to the cell's line rather than its own.
  const cell = (row: HTMLTableRowElement) => {
    const [first, middle, last] = [...row.cells].map((c) => getComputedStyle(c));
    return {
      face: {
        ...readFace(row.cells[1] as HTMLElement),
        // Stated whole, as the row inherits the table's type, not the field's.
        type: `font-size: ${middle?.fontSize}; font-weight: ${middle?.fontWeight}; letter-spacing: ${middle?.letterSpacing}`,
      },
      inline: `${middle?.paddingInlineStart} ${middle?.paddingInlineEnd}`,
      edges: [first?.paddingInlineStart, last?.paddingInlineEnd],
    };
  };
  const th = cell(headRow),
    td = cell(bodyRow);
  const faces: [string, BlockFace][] = nodes.map(([tag, node]) => [
    tag,
    tag === "li"
      ? li
      : tag === "pre"
        ? pre
        : tag === "blockquote"
          ? quote
          : tag === "table"
            ? table
            : readFace(node),
  ]);
  probe.remove();
  const rules = [];
  for (const [tag, { type, start, end }] of faces) {
    const list = tag === "ul" || tag === "ol";
    rules.push(
      `.lf-face-${tag} { ${type} }`,
      `.lf-starts-${tag} { --lf-gap-start: ${list ? collapsed(start, li.start) : start}px }`,
      `.lf-ends-${tag} { --lf-gap-end: ${list ? collapsed(end, li.end) : end}px }`,
    );
  }
  // Each room above or below a line is its own term, which text-field.js adds up on the
  // line (`.cm-line`), as the display adds a quote's padding to the gap above it and a
  // code block's to its quote's.
  rules.push(
    `.lf-face-gap { line-height: ${GAP} }`,
    `.lf-face-gap-above { --lf-above-gap: ${GAP} }`,
    `.lf-face-code { padding-inline: ${pre.inset} }`,
    `.lf-face-quote { margin-inline-start: ${quote.indent}; --lf-quote-inset: ${quote.inset} }`,
    `.lf-face-quote-first { --lf-above-quote: ${quote.padStart}px }`,
    `.lf-face-quote-last { --lf-below-quote: ${quote.padEnd}px }`,
    `.lf-face-table-last { --lf-below-table: ${table.padEnd}px }`,
    // A table's rows (`decorate`): the head's lower padding is its delimiter row's line.
    `.lf-face-table .lf-md-cell { padding-block: ${td.face.padStart}px ${td.face.padEnd}px; padding-inline: ${td.inline} }`,
    `.lf-face-table .lf-md-cell:first-child { padding-inline-start: ${td.edges[0]} }`,
    `.lf-face-table .lf-md-cell-end { padding-inline-end: ${td.edges[1]} }`,
    `.lf-face-table.lf-md-table-row:not(.lf-md-table-head, .lf-md-table-rule) { ${td.face.type} }`,
    `.lf-face-table.lf-md-table-head { ${th.face.type} }`,
    `.lf-face-table.lf-md-table-head .lf-md-cell { padding-block: ${th.face.padStart}px 0; padding-inline: ${th.inline} }`,
    `.lf-face-table.lf-md-table-head .lf-md-cell:first-child { padding-inline-start: ${th.edges[0]} }`,
    `.lf-face-table.lf-md-table-head .lf-md-cell-end { padding-inline-end: ${th.edges[1]} }`,
    `.lf-face-table.lf-md-table-rule { line-height: ${th.face.padEnd}px }`,
    `.lf-face-item { --lf-above-item: ${collapsed(li.end, li.start)}px }`,
    `.lf-face-list-lead { --lf-above-item: ${collapsed(0, li.start)}px }`,
    `.lf-face-list-tail { --lf-below-item: ${collapsed(0, li.end)}px }`,
  );
  return rules.join("\n");
}

// Each outermost block's lines name its face, and the lines between two blocks the gap
// the display leaves there: the blank lines that part them in the source, or the
// second's first line where none do. Only a field that edits in place has rules for the
// names (`readFaces`). A quote's and an item's insets are their boxes' (`decorate`). An
// item after the first in a list stands its gap above it.
// The display trims the outer margins of its first and last blocks, so the field
// leaves none there, but a list's first and last items keep theirs.
const blockTag = (token: Token) => (isCode(token) ? "pre" : token.tag);

export function standBlocks(
  state: EditorState,
  blocks: PlacedTokens,
  out: Range<Decoration>[],
  line: (className: string) => Decoration,
) {
  const named = (from: number, cls: string) => out.push(line(cls).range(from));
  // One blank line stands as the gap. In a run of them, the first and last lines stand
  // as the gaps the prose leaves above and below a paragraph, and each line between as
  // one of its lines, so every Return shows a line. Words typed on the one line between
  // two gaps move nothing. In a longer run, the lines beside the new paragraph become its
  // gaps, so the words below it rise by a line less a gap. The display draws the run as
  // one gap, and saving writes it as one blank line (`oneLinePerGap`).
  const gapLines = (from: number, to: number, prior: string, next: string) => {
    const first = state.doc.lineAt(from);
    const last = state.doc.lineAt(to - 1);
    if (first.number === last.number) {
      named(first.from, `lf-face-gap lf-ends-${prior} lf-starts-${next}`);
      return;
    }
    named(first.from, `lf-face-gap lf-ends-${prior} lf-starts-p`);
    for (let n = first.number + 1; n < last.number; n++)
      named(state.doc.line(n).from, "lf-face-p");
    named(last.from, `lf-face-gap lf-ends-p lf-starts-${next}`);
  };
  // The block before the one being read in each container still open, by level: the
  // draft itself and each quote. A list's items stand apart by their own gap.
  const before: ({ tag: string; to: number } | null)[] = [];
  const open: { type: string; to: number; level: number }[] = [];
  let item: { to: number } | null = null;
  const blank = blankLines(state.doc, blocks);
  for (const { token, from, to } of blocks) {
    if (!token.block) continue;
    const tag = blockTag(token);
    // A heading and a code block wear their faces wherever they stand.
    if (token.type === "heading_open")
      eachLine(state.doc, from, to, (each) => named(each.from, `lf-face-${tag}`));
    else if (isCode(token))
      eachLine(state.doc, from, to, (each) => named(each.from, "lf-face-code"));
    else if (token.type === "table_open") {
      eachLine(state.doc, from, to, (each) => named(each.from, "lf-face-table"));
      named(state.doc.lineAt(Math.max(from, to - 1)).from, "lf-face-table-last");
    }
    for (let last = open.at(-1); last && last.to <= from; last = open.at(-1)) {
      before.length = last.level + 1;
      open.pop();
    }
    const within = open.at(-1)?.type;
    // Only an item after another of its own list stands that item's gap above it.
    if (token.type === "bullet_list_open" || token.type === "ordered_list_open")
      item = null;
    else if (token.type === "list_item_open") {
      if (item?.to === from) named(from, "lf-face-item");
      item = { to };
    }
    if (CONTAINER.test(token.type))
      open.push({ type: token.type, to, level: token.level });
    if (token.type === "list_item_open" || within === "list_item_open") continue;
    const level = token.level;
    if (!Object.hasOwn(FACE_ELEMENTS, tag)) {
      before[level] = null;
      continue;
    }
    // A quote trims its edge blocks' margins down through the lists they open (base.css,
    // the frame trim), so only a list at the draft's own edge keeps its edge item's.
    const list = level === 0 && (tag === "ul" || tag === "ol");
    if (list && from === 0) named(0, "lf-face-list-lead");
    if (list && to >= state.doc.length)
      named(state.doc.lineAt(state.doc.length).from, "lf-face-list-tail");
    const prior = before[level];
    if (prior && prior.to < from) gapLines(prior.to, from, prior.tag, tag);
    else if (prior)
      named(from, `lf-face-gap-above lf-ends-${prior.tag} lf-starts-${tag}`);
    // A block's reading can take in the blank lines after it, which part it from the next.
    let end = to;
    while (end > from && blank(state.doc.lineAt(end - 1).number))
      end = state.doc.lineAt(end - 1).from;
    before[level] = { tag, to: end };
    before.length = level + 1;
    if (token.type === "paragraph_open" && level === 0)
      eachLine(state.doc, from, to, (each) => named(each.from, "lf-face-p"));
    else if (token.type === "blockquote_open" && level === 0) {
      named(from, "lf-face-quote-first");
      named(state.doc.lineAt(Math.max(from, end - 1)).from, "lf-face-quote-last");
    }
  }
}

// The words as a field that edits in place saves them: each run of blank lines
// between two lines that hold words or markup written as its last line, the one blank
// line the display draws as the gap there (`standBlocks`), so the words reopen where
// the display shows them. A run inside a quote or a list goes the same way. Blank
// lines at the start or end, and those code holds, stay. So does a run without whose
// lines the display would draw the words otherwise, as it starts a second list after
// an empty item and two blank lines. Only the renderer knows each such rule, so saving
// draws the words both ways and compares them, run by run where dropping every run at
// once draws them otherwise.
export function oneLinePerGap(
  state: EditorState,
  messageFacet: Facet<boolean, boolean>,
) {
  const { doc } = state;
  const reading = state.facet(messageFacet);
  const source = doc.toString();
  const blank = blankLines(doc, placedMarkdownTokens(source, reading));
  const runs: { from: number; to: number }[] = [];
  let run = 0;
  for (let n = 1; n <= doc.lines; n++) {
    if (blank(n)) {
      run ||= n;
      continue;
    }
    if (run > 1 && n - run > 1)
      runs.push({ from: doc.line(run).from, to: doc.line(n - 1).from });
    run = 0;
  }
  if (!runs.length) return source;
  const shown = renderMarkdown(source, {}, reading);
  const saved = (dropped: { from: number; to: number }[]) =>
    state.changes(dropped).apply(doc).toString();
  if (renderMarkdown(saved(runs), {}, reading) === shown) return saved(runs);
  const spare: { from: number; to: number }[] = [];
  for (const drop of runs)
    if (renderMarkdown(saved([...spare, drop]), {}, reading) === shown)
      spare.push(drop);
  return saved(spare);
}
