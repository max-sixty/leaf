/* Display face measurement, block-gap standing, and save-time gap normalization for
 * fields that edit Markdown in place.
 *
 * `readFaces` measures the computed type, margins, padding and insets of the display
 * element's blocks through a hidden sibling probe and emits CSS: the `.lf-face-*` classes
 * for each block's type, and each block's margins and padding as variables.
 * `standBlocks` adds those variables up into the room between each two rows, as the
 * display collapses margins and stacks padding, so each row stands at the display's
 * exact vertical rhythm. `oneLinePerGap` collapses runs of blank lines between blocks
 * back to the single blank line the display draws as a gap whenever doing so preserves
 * the rendered output.
 */
import { placedMarkdownTokens, renderMarkdown } from "../../lib/markdown.js";
import {
  CONTAINER,
  blankLines,
  eachLine,
  isCode,
  type PlacedTokens,
} from "./field-editor-reading.js";
import type { EditorState, Facet, Line, Range } from "@codemirror/state";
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
// The blocks whose padding sets their rows apart from their neighbours'. A code block's
// is its fence lines' or its edge lines' own (field-editor-preview.js, `decorate`).
const PADDED = new Set(["blockquote", "table"]);

// The rules that draw each block in the face the cascade gives it in `display`, the
// element whose blocks the field's words are shown as: their type, and the margins and
// padding that set them apart from their neighbours. The probe is an empty copy of that
// element standing beside the field, in its place among its siblings, so the page's own
// rules, which skip Leaf's interface, and its density reach the probe's blocks as they
// reach the display's.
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
  // Type the field already inherits stays inherited. How a block wraps its rows is part
  // of its type, as a heading balances its rows.
  const own = getComputedStyle(field);
  const TYPE = [
    ...["font-size", "line-height", "font-weight", "letter-spacing"],
    "text-wrap-style",
  ];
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
  const sides = [];
  for (const [tag, { type, start, end, padStart, padEnd }] of faces) {
    rules.push(`.lf-face-${tag} { ${type} }`);
    sides.push(`--lf-${tag}-mt: ${start}px; --lf-${tag}-mb: ${end}px;`);
    if (PADDED.has(tag))
      sides.push(`--lf-${tag}-pt: ${padStart}px; --lf-${tag}-pb: ${padEnd}px;`);
  }
  rules.push(
    `.cm-content { ${sides.join(" ")} }`,
    `.lf-face-code { padding-inline: ${pre.inset} }`,
    `.lf-face-quote { margin-inline-start: ${quote.indent}; --lf-quote-inset: ${quote.inset} }`,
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
  );
  return rules.join("\n");
}

// A box the display draws a block in, by the tag the renderer sends the block as, or ""
// where Leaf reads no margins for it: a tight list's paragraph, which the renderer sends
// as bare words, or a block of HTML. A quote trims its first and last children's outer
// margins, and the trim follows each edge down through the edge child's own first or
// last child (base.css); the draft trims its own first and last children's only
// (draft.css). `trimmed` is a box's top margin trimmed, and `edge` its passing that on.
type Box = {
  tag: string;
  parent: Box | null;
  line: number;
  to: number;
  kids: number;
  held: boolean;
  trimmed: boolean;
  edge: boolean;
};
// A margin or a padding between two rows, of a box around the row above (`a`) or below.
type Part = { name: string; pad: boolean; side: "a" | "b" };
const blockTag = (token: Token) => (isCode(token) ? "pre" : token.tag);

// The room the parts leave, as CSS over the margins and paddings `readFaces` reads: each
// run of margins collapsed as the platform collapses adjoining margins, and each
// padding, which parts two runs, added.
function sum(parts: Part[]) {
  const terms = [];
  let run: string[] = [];
  const flush = () => {
    const vars = run.map((name) => `var(${name})`).join(", ");
    if (run.length) terms.push(`max(${vars}, 0px) + min(${vars}, 0px)`);
    run = [];
  };
  for (const { name, pad } of parts) {
    if (!pad) run.push(name);
    else {
      flush();
      terms.push(`var(${name})`);
    }
  }
  flush();
  return terms.length ? `calc(${terms.join(" + ")})` : null;
}

// Each row of the draft stands the room the display leaves between it and the row
// before: the margins of the boxes that end after that row and start before this one,
// collapsed, and the paddings between them. Paddings stand on the rows beside them,
// inside their own boxes. The margins stand on the blank lines between the two rows;
// with none, they stand on the second row, or on the first where only the second starts
// a quote or a code block, so they stay outside its frame as the display's margin does.
// One blank line stands as all the margins. In a run of them, the first and last lines
// stand as the room the prose leaves above and below a paragraph, and each line between
// as one of its lines, so every Return shows a line. Words typed on the one line between
// two gaps move nothing. The display draws the run as one gap, and saving writes it as
// one blank line (`oneLinePerGap`). The room below a row stands on its last line, or the
// first of those the preview joins it to (`joined`). Each block's lines also wear its
// type (`readFaces`). Only a field that edits in place has the margins and paddings
// these name.
export function standBlocks(
  state: EditorState,
  blocks: PlacedTokens,
  out: Range<Decoration>[],
  line: (spec: { class?: string; attributes?: { style: string } }) => Decoration,
  joined: (line: Line) => boolean,
) {
  const { doc } = state;
  const named = (n: number, cls: string) =>
    out.push(line({ class: cls }).range(doc.line(n).from));
  const styled = (n: number, style: string) =>
    out.push(line({ attributes: { style } }).range(doc.line(n).from));
  const blank = blankLines(doc, blocks);
  const root: Box = {
    ...{ tag: "", parent: null, line: 0, to: Infinity },
    ...{ kids: 0, held: true, trimmed: false, edge: false },
  };
  // A box and the boxes around it, innermost first.
  const around = (box: Box | undefined) => {
    const boxes = [];
    for (let b = box; b && b !== root; b = b.parent ?? undefined) boxes.push(b);
    return boxes;
  };
  const p = (edge: string, side: "a" | "b") => ({
    name: `--lf-p-${edge}`,
    pad: false,
    side,
  });
  let last: { box: Box; line: number } | undefined;

  // The room between the last row and the next, or the draft's end.
  const stand = (next?: { box: Box; line: number }) => {
    const above = around(last?.box);
    const below = around(next?.box);
    const ending = above.filter((b) => !below.includes(b));
    const starting = below.filter((b) => !above.includes(b)).reverse();
    const closes = (b: Box) =>
      b.parent === root ? !next : ending.includes(b.parent as Box);
    const edgeEnd = (b: Box): boolean =>
      b !== root &&
      closes(b) &&
      (b.parent?.tag === "blockquote" || edgeEnd(b.parent as Box));
    const parts: Part[] = [];
    const add = (b: Box, edge: string, side: "a" | "b") =>
      b.tag &&
      (edge[0] === "m" || PADDED.has(b.tag)) &&
      parts.push({ name: `--lf-${b.tag}-${edge}`, pad: edge[0] === "p", side });
    for (const b of ending) {
      add(b, "pb", "a");
      if (!(closes(b) && (b.parent === root || edgeEnd(b)))) add(b, "mb", "a");
    }
    for (const b of starting) {
      if (!b.trimmed) add(b, "mt", "b");
      add(b, "pt", "b");
    }
    // The paddings of the boxes around the row above, up to the last, stand on it, and
    // those around the row below, from the first; the margins between are the gap.
    let inAbove = 0;
    parts.forEach((part, at) => part.pad && part.side === "a" && (inAbove = at + 1));
    let inBelow = parts.findIndex((part) => part.pad && part.side === "b");
    if (inBelow < 0) inBelow = parts.length;
    let gap = parts.slice(inAbove, inBelow);
    const rooms = [];
    for (let n = (last?.line ?? Infinity) + 1; next && n < next.line; n++)
      if (blank(n)) rooms.push(n);
    const [first, ...rest] = rooms;
    const final = rest.pop();
    if (first !== undefined) {
      const run =
        final === undefined
          ? gap
          : [...gap.filter((x) => x.side === "a"), p("mt", "b")];
      styled(first, `line-height: ${sum(run) ?? "0px"}`);
      for (const n of rest) named(n, "lf-face-p");
      if (final !== undefined)
        styled(
          final,
          `line-height: ${sum([p("mb", "a"), ...gap.filter((x) => x.side === "b")])}`,
        );
      gap = [];
    }
    const framed = (boxes: Box[]) =>
      boxes.some((b) => b.tag === "blockquote" || b.tag === "pre");
    const low = !next || (framed(starting) && !framed(ending));
    const under = sum([...parts.slice(0, inAbove), ...(low ? gap : [])]);
    const over = sum([...(low ? [] : gap), ...parts.slice(inBelow)]);
    if (last && under) {
      let n = last.line;
      while (n > 1 && joined(doc.line(n))) n--;
      styled(n, `--lf-room-below: ${under}`);
    }
    if (next && over) styled(next.line, `--lf-room-above: ${over}`);
  };

  // A row of `box`, from line `first` to line `end`.
  const row = (box: Box, first: number, end: number) => {
    stand({ box, line: first });
    last = { box, line: end };
  };
  // An item that holds nothing draws its marker's row, as the display draws it.
  const close = (box: Box) =>
    box.tag === "li" && !box.held && row(box, box.line, box.line);
  let open = root;
  let leaf = 0;
  for (const { token, from, to } of blocks) {
    // A table's rows are the table's own.
    if (!token.block || from < leaf) continue;
    for (; open.to <= from; open = open.parent as Box) close(open);
    open.held = true;
    const element = !token.hidden;
    const tag = blockTag(token);
    const at = element && open.kids++ === 0;
    const frame = open.tag === "blockquote" || open.edge;
    const first = doc.lineAt(from).number;
    const box: Box = {
      ...{ tag: element && Object.hasOwn(FACE_ELEMENTS, tag) ? tag : "", parent: open },
      ...{ line: first, to, kids: 0, held: false },
      ...{ trimmed: at && (frame || open === root), edge: at && frame },
    };
    if (token.type === "heading_open")
      eachLine(doc, from, to, (each) => named(each.number, `lf-face-${tag}`));
    else if (isCode(token))
      eachLine(doc, from, to, (each) => named(each.number, "lf-face-code"));
    else if (token.type === "table_open")
      eachLine(doc, from, to, (each) => named(each.number, "lf-face-table"));
    else if (token.type === "paragraph_open" && token.level === 0)
      eachLine(doc, from, to, (each) => named(each.number, "lf-face-p"));
    if (CONTAINER.test(token.type)) {
      open = box;
      continue;
    }
    let end = doc.lineAt(Math.max(from, to - 1)).number;
    while (end > first && blank(end)) end--;
    leaf = to;
    row(box, first, end);
  }
  for (; open !== root; open = open.parent as Box) close(open);
  stand();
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
