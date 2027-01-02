/* Live Markdown preview decorations, block wrappers and replacement widgets for a
 * field's editor.
 *
 * The draft is read by the renderer that will send it (`field-editor-reading.js`), so
 * the preview styles the exact constructs, links, formulas, tables, quotes, list items,
 * and code blocks the message or body draws, revealing each construct's syntax by
 * `reveals` (holding current decorations while the mouse button is down, `press`).
 *
 * Rejected: a class on each line for quotes and list items, which CodeMirror merges so
 * every level of a nested quote drew one rule at one inset and a code block's frame
 * replaced its quote's; and boxes for quotes alone, which put a quote's rule outside the
 * item holding it and the item's bullet inside the quote. Each quote and list item is a
 * ranked `BlockWrapper` box instead.
 */
import {
  BlockWrapper,
  Decoration,
  Direction,
  EditorState,
  EditorView,
  StateEffect,
  StateField,
  ViewPlugin,
  WidgetType,
} from "/vendor/codemirror.esm.js";
import { hangColumns } from "../../shared/code-hang.js";
import { hasFormulaClass } from "../../shared/declared-fact.js";
import { formulaElement, formulasReady, loadFormulas } from "../../shared/formulas.js";
import { isBlockPlacement, renderInlineMarkdown } from "../../shared/markdown.js";
import {
  arrived,
  codeRows,
  container,
  eachLine,
  indentation,
  options,
  type Placement,
  type Reading,
  reading,
  reveals,
  shownSpan,
  showsSpaces,
  tableRow,
  trailingIndentation,
} from "./field-editor-reading.js";
import type { Range, TransactionSpec } from "@codemirror/state";

/** The renderer's token types the preview draws (`decorate`), each as close to the
 * message as the editor's lines allow; it reads no other, so the source of any other
 * stays as typed. tests/runtime/markdown-preview.test.mjs holds every rule the renderer
 * enables to this list or to its recorded exceptions, such as a link's definition. */
export const DRAWN = new Set([
  "paragraph_open",
  "heading_open",
  "blockquote_open",
  "bullet_list_open",
  "ordered_list_open",
  "list_item_open",
  "fence",
  "code_block",
  "hr",
  "text",
  "hardbreak",
  "code_inline",
  "em_open",
  "strong_open",
  "s_open",
  "link_open",
  "image",
  "html_inline",
  "table_open",
  "tr_open",
]);

const hide = Decoration.replace({});
// Hidden syntax that opens what follows it, such as a code span's opening backtick or
// an escape's backslash. It takes no room, so a caret before it and one after it stand
// at the same spot, though a letter typed after it goes inside (`openingBefore`).
const hideOpening = Decoration.replace({});
const dim = Decoration.mark({ class: "lf-md-mark" });
const link = Decoration.mark({ class: "lf-md-link", inclusive: true });
const unseen = Decoration.mark({
  class: "lf-md-unseen",
  attributes: { "aria-hidden": "true" },
});
// A container's marker in its source, a quote's `>`, an item's bullet or number or the
// spaces that indent a later line, and the run of them that opens a line (`decorate`),
// which holds the room kept at its end.
const unseenMarker = (kind: "quote" | "item" | "indent") =>
  Decoration.mark({
    class: `lf-md-marker lf-md-${kind}-marker lf-md-unseen`,
    attributes: { "aria-hidden": "true" },
  });
const unseenMarkers = {
  quote: unseenMarker("quote"),
  item: unseenMarker("item"),
  indent: unseenMarker("indent"),
};
const shownQuoteMarker = Decoration.mark({
  class: "lf-md-marker lf-md-quote-marker lf-md-mark",
});
const markerRun = Decoration.mark({
  class: "lf-md-markers",
  inclusiveEnd: true,
});
// The `|` opening a drawn cell, and the spaces after it: unseen and taking no room, they
// keep an empty cell in the table.
const unseenPipe = Decoration.mark({
  class: "lf-md-pipe lf-md-unseen",
  attributes: { "aria-hidden": "true" },
});
// A table's cell (`decorate`), aligned as its column's delimiter says. It holds every
// character of its stretch of the row, and the hidden spaces at its ends, since anything
// outside every cell would stand in the table as a cell of its own.
const cellClass = (align: string) => `lf-md-cell lf-md-align-${align}`;
const cellFace = (align: string) =>
  Decoration.mark({ class: cellClass(align), inclusive: true });
const cellFaces = {
  start: cellFace("start"),
  center: cellFace("center"),
  right: cellFace("right"),
} as const;
// A row's source in one line across the table: a cell of no width (`rowRoom`), whose words
// run on over the cells after it. The delimiter row's stands there always, unseen until the
// caret comes. The cell stays at the table's near edge as a table too wide for the box
// scrolls. The source starts after it (`inclusiveStart`), since of two marks on one range,
// CodeMirror draws the later to start inside the other.
const rowRoom = Decoration.mark({ class: "lf-md-row-room", inclusive: true });
const rowSource = Decoration.mark({
  class: "lf-md-row-source",
  inclusiveStart: false,
  inclusiveEnd: true,
});
// Those cells, unseen, each a line of `cells`. They keep the table's columns as wide as
// they were drawn and the row at least as tall, so showing its source moves no other row.
// A caret stop beside them (`cm-widgetBuffer`) would stand in the table as one more cell.
class DrawnCells extends WidgetType {
  declare cells: string;
  declare faces: string;
  noBuffer = true;

  constructor(cells: string, faces: string) {
    super();
    this.cells = cells;
    this.faces = faces;
  }
  eq(other: DrawnCells) {
    return other.cells === this.cells && other.faces === this.faces;
  }
  toDOM(view: EditorView) {
    const { leaves, picture } = view.state.facet(options);
    const row = document.createElement("span");
    row.className = "lf-md-drawn-cells";
    row.setAttribute("aria-hidden", "true");
    const faces = this.faces.split("\n");
    this.cells.split("\n").forEach((source, column) => {
      const drawn = document.createElement("template");
      drawn.innerHTML = renderInlineMarkdown(source);
      for (const link of drawn.content.querySelectorAll("a"))
        if (leaves(link.href)) link.part.add("lf-external-mark");
      for (const image of drawn.content.querySelectorAll("img"))
        image.replaceWith(
          new Picture(picture(image.getAttribute("src") ?? ""), image.alt).toDOM(view),
        );
      const cell = document.createElement("span");
      cell.className = faces[column] ?? "";
      cell.append(drawn.content);
      row.append(cell);
    });
    return row;
  }
}
// A column's alignment, as the renderer reads its delimiter: a left one is the
// start's.
const alignment = (align: string | undefined) =>
  align === "center" || align === "right" ? align : "start";
// The room a container's marker takes in a run, for a container whose marker the line
// doesn't hold, as a quote's lazy line and an item's later line don't, so the markers
// before it stand in their own containers' insets.
class Inset extends WidgetType {
  declare kind: "quote" | "item";

  constructor(kind: "quote" | "item") {
    super();
    this.kind = kind;
  }
  eq(other: Inset) {
    return other.kind === this.kind;
  }
  toDOM() {
    const room = document.createElement("span");
    room.className = `lf-md-marker lf-md-${this.kind}-marker`;
    room.setAttribute("aria-hidden", "true");
    return room;
  }
}
const insets = {
  quote: Decoration.widget({ widget: new Inset("quote"), side: -1 }),
  item: Decoration.widget({ widget: new Inset("item"), side: -1 }),
};
const line = (cls: string) => Decoration.line({ class: cls });
const oneRow = line("lf-md-one-row");
// A quote and a list item are each a box around their lines, as the message's
// blockquote and li are, so a nested one stands inside its container with the
// container's rule and inset beside it, and so does a code block in either. An item
// wears the marker a message's list draws there: the bullet the platform's style sheet
// nests, or the item's number in its list. A line stands in its items' boxes only while
// it shows no marker as typed (`plain`), so its words move as the caret enters one. The
// maintainer chose that over a `-` standing in the inset of the bullet it replaces.
// A box takes the lines that start in its range, including one starting at its end,
// so it ends on its last line's break. CodeMirror carries a box on into a later one
// that equals it, so each names its level, and a container is ranked outside its
// contents.
const BULLETS = ["lf-md-disc", "lf-md-circle", "lf-md-square"];
// A line that holds nothing yet but the start of an item's marker, and its indent.
const STARTED = /^[ \t]*(?:[-+*]|\d{1,9}[.)]?)$/;
const box = (
  from: number,
  to: number,
  level: number,
  attributes: Record<string, string>,
) =>
  BlockWrapper.create({
    tagName: "div",
    attributes: { ...attributes, "data-lf-level": String(level) },
    rank: 100 - level,
  }).range(from, Math.max(from, to - 1));

// The inline constructs the preview draws, by the renderer's token type: each as the
// element the renderer sends it as.
const INLINE: Readonly<Partial<Record<string, Decoration>>> = {
  code_inline: Decoration.mark({
    tagName: "code",
    attributes: { dir: "ltr" },
    bidiIsolate: Direction.LTR,
  }),
  em_open: Decoration.mark({ tagName: "em" }),
  strong_open: Decoration.mark({ tagName: "strong" }),
  s_open: Decoration.mark({ tagName: "s" }),
};

// A picture's syntax, while the caret is away, is the picture the message shows for it,
// from the source the parser resolved, a reference's included, at the address the
// editor's owner gives it (`options`). A press on it puts the caret in its source.
class Picture extends WidgetType {
  declare src: string;
  declare alt: string;

  constructor(src: string, alt: string) {
    super();
    this.src = src;
    this.alt = alt;
  }
  eq(other: Picture) {
    return other.src === this.src && other.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.className = "lf-md-picture";
    img.alt = this.alt;
    img.src = this.src;
    img.addEventListener("load", () => view.requestMeasure(), { once: true });
    return img;
  }
  ignoreEvent() {
    return false;
  }
}
// External links combine `.lf-md-link` and `part="lf-external-mark"` into one mark
// decoration on their last line. Keeping them in one mark avoids overlapping
// equal-side marks that CodeMirror can invert and split when another link precedes
// it on the same line, and lets the icon inherit `.lf-md-link`'s color. Both
// `link` and `externalLink` are inclusive so they wrap trailing `Spelled` entities.
const externalLink = Decoration.mark({
  class: "lf-md-link",
  attributes: { part: "lf-external-mark" },
  inclusive: true,
});
// The character an entity names, where the message shows it. An entity widget
// (`noBuffer: true`) reveals its source whenever the caret touches either end, so it
// omits CodeMirror's `cm-widgetBuffer` images (which break kerning on pairs like
// `“A”` and `V’s`).
class Spelled extends WidgetType {
  declare shown: string;
  declare noBuffer: boolean;

  constructor(shown: string, noBuffer: boolean = false) {
    super();
    this.shown = shown;
    this.noBuffer = noBuffer;
  }
  eq(other: Spelled) {
    return other.shown === this.shown && other.noBuffer === this.noBuffer;
  }
  toDOM() {
    const words = document.createElement("span");
    words.textContent = this.shown;
    return words;
  }
  ignoreEvent() {
    return false;
  }
}
// A task item's box, as the message draws it: disabled, so it shows the state the
// source writes, which only the source changes.
class TaskBox extends WidgetType {
  declare checked: boolean;

  constructor(checked: boolean) {
    super();
    this.checked = checked;
  }
  eq(other: TaskBox) {
    return other.checked === this.checked;
  }
  toDOM() {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "task-list-item-checkbox";
    box.disabled = true;
    box.checked = this.checked;
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

// A typeset formula (readings/formulas.js): inline ($`…`$) or display (```math),
// drawn as the page's Temml MathML while the caret is away so opening the field
// moves no word or line. Clicking or arrowing into its range reveals its raw LaTeX.
class Formula extends WidgetType {
  declare latex: string;
  declare display: boolean;

  constructor(latex: string, display: boolean) {
    super();
    this.latex = latex;
    this.display = display;
  }
  eq(other: Formula) {
    return other.latex === this.latex && other.display === this.display;
  }
  toDOM() {
    const host = formulaElement(this.latex, this.display);
    if (!host) throw new Error("leaf: validated formula did not typeset");
    if (this.display) {
      const block = document.createElement("div");
      block.className = "lf-md-formula-block";
      block.append(host);
      return block;
    }
    host.className = "lf-md-formula";
    return host;
  }
  ignoreEvent() {
    return false;
  }
}
// A caret at a code span's start stands beside an empty widget there, outside the
// chip, so it takes the caret stop CodeMirror keeps beside a widget
// (`cm-widgetBuffer`) rather than the code's own text past the chip's padding, and is
// drawn where the next letter lands.
const edgeStop = new Spelled("");
const validFormulas = new Map<string, boolean>();
const isInlineFormula = (token: Placement["token"]) =>
  token.type === "code_inline" && hasFormulaClass(String(token.attrGet("class") ?? ""));
const isDisplayFormula = (token: Placement["token"]) =>
  token.type === "fence" && token.info.trim().split(/\s+/)[0] === "math";

// The draft's decorations, and the boxes its quotes and list items stand in.
function decorate(state: EditorState, { placed, items }: Reading) {
  const { leaves, picture } = state.facet(options);
  const out: Range<Decoration>[] = [];
  const blocks: Range<Decoration>[] = [];
  const runs: Range<Decoration>[] = [];
  const boxes: Range<BlockWrapper>[] = [];
  let needsFormulas = false;
  const readyFormula = (latex: string, display: boolean) => {
    if (!formulasReady()) {
      needsFormulas = true;
      return false;
    }
    const key = `${display}\n${latex}`;
    const cached = validFormulas.get(key);
    if (cached !== undefined) return cached;
    const ok = formulaElement(latex, display) !== null;
    validFormulas.set(key, ok);
    return ok;
  };
  // The lines whose leading
  // spaces the message drops, by the level of the block they lead, the blocks whose
  // lines draw their own leading spaces (code, by its reading, and a rule), the
  // containers' markers, and the containers.
  const leads: [number, number][] = [];
  const whole = new Set<number>();
  // The table whose rows the placements after it read.
  let table: {
    from: number;
    to: number;
    level: number;
    aligns: string[];
  } | null = null;
  type Marker = {
    from: number;
    to: number;
    kind: "quote" | "item" | "indent";
    level: number;
    line: number;
  };
  // The containers' markers, by the start of the line each opens.
  const opening = new Map<number, Marker[]>();
  const open = (marker: Marker) => {
    const line = opening.get(marker.line);
    if (line) line.push(marker);
    else opening.set(marker.line, [marker]);
  };
  // The spaces that indent a line inside a quote or an item. They belong to no one
  // container, so no container's marker stands outside them (`level`).
  const indent = (line: number, from: number, to: number) => {
    if (from < to) open({ from, to, kind: "indent", level: Infinity, line });
  };
  // The containers, and what an item's box wears.
  const held: {
    from: number;
    to: number;
    kind: "quote" | "item";
    level: number;
    attributes?: Record<string, string>;
  }[] = [];
  // The lines drawn as typed: one whose item marker the caret is in, and one the caret is
  // on that so far holds only a marker's start (`STARTED`). Such a line shows its indent
  // and markers, and stands in its innermost quote, whose level this holds by the line's
  // start, and in no item inside that.
  const plain = new Map<number, number>();
  const typed = (line: number, level: number) => level > (plain.get(line) ?? Infinity);
  const quoteAt = (at: number) =>
    held.findLast((c) => c.kind === "quote" && c.from <= at && at < c.to)?.level ?? -1;
  // Where the markers end that open the line starting at `line` for the containers
  // outside `level`: a block inside them starts on that line no earlier.
  const after = (line: number, level: number) =>
    Math.max(
      line,
      ...(opening.get(line) ?? []).filter((m) => m.level < level).map((m) => m.to),
    );
  const add = (from: number, to: number, deco: Decoration) => {
    if (from >= to) return;
    // A hidden range may not hold a line break; such syntax stays drawn.
    if (
      (deco === hide || deco === hideOpening) &&
      state.doc.sliceString(from, to).includes("\n")
    )
      deco = dim;
    out.push(deco.range(from, to));
  };
  // Whether a link shows words for the external mark to follow (base/links.ts): a
  // token inside it has words. An image the reading draws as a picture has none.
  const linkHasWords = (at: number, limit: number) => {
    for (let i = at + 1; i < placed.length && placed[i]!.from < limit; i++)
      if (/\S/.test(placed[i]!.words ?? "")) return true;
    return false;
  };
  // Where the paragraph that shows its spaces (`showsSpaces`) ends. Its inline tokens
  // follow it in source order.
  let preserveSpacesUntil = 0;
  // Whether the row starts here or a space was just drawn, so that the message draws no
  // space next, as where a link's words open with one.
  let spaced = true;
  for (let placedIndex = 0; placedIndex < placed.length; placedIndex++) {
    const placement = placed[placedIndex]!;
    const { token, from, to, content, spelled, words: said } = placement;
    const item = items.get(placement);
    if (token.type === "text") {
      const text = state.doc.sliceString(from, to);
      if (from >= preserveSpacesUntil)
        for (const run of text.matchAll(/^ +| {2,}/g)) {
          const [a, b] = [from + run.index, from + run.index + run[0].length];
          const kept = run.index === 0 && spaced ? 0 : 1;
          if (!reveals(state, a, b)) add(a, b - kept, hide);
        }
      spaced = text.endsWith(" ");
    } else if (token.block || /break$/.test(token.type)) spaced = true;
    else if (token.nesting === 0) spaced = false;
    if (!DRAWN.has(token.type)) continue;
    // A block's range runs on to the next line's start, where a caret stands on
    // the line below it, so its syntax shows while the selection reaches its own
    // lines.
    const end = token.block ? state.doc.lineAt(Math.max(from, to - 1)).to : to;
    const syntax = reveals(state, from, end) ? dim : hide;
    // Source the message shows as other characters: an escape's backslash is hidden,
    // and an entity is the character it names.
    for (const [a, b, shown] of spelled ?? []) {
      const revealed = reveals(state, a, b);
      if (state.doc.sliceString(a, b).endsWith(shown))
        add(a, b - shown.length, revealed ? dim : hideOpening);
      else if (revealed) add(a, b, dim);
      else
        out.push(Decoration.replace({ widget: new Spelled(shown, true) }).range(a, b));
    }
    const words: [number, number] | undefined =
      token.type === "code_inline" ? shownSpan(state, placement) : content;
    if (words) {
      if (words[0] > words[1]) continue;
      if (
        isInlineFormula(token) &&
        !reveals(state, from, to) &&
        readyFormula(token.content, false)
      ) {
        const target = state.doc.sliceString(from, to).includes("\n") ? blocks : out;
        target.push(
          Decoration.replace({ widget: new Formula(token.content, false) }).range(
            from,
            to,
          ),
        );
        continue;
      }
      const inline = INLINE[token.type];
      if (inline) add(from, to, inline);
      else if (token.type === "link_open" && typeof token.lfSource?.url === "string") {
        if (
          !reveals(state, words[1], words[1]) &&
          leaves(token.lfSource.url) &&
          linkHasWords(placedIndex, words[1])
        ) {
          const last = Math.max(words[0], state.doc.lineAt(words[1]).from);
          add(words[0], last, link);
          add(last, words[1], externalLink);
        } else {
          add(words[0], words[1], link);
        }
      }
      add(from, words[0], syntax === hide ? hideOpening : syntax);
      add(words[1], to, syntax);
      if (token.type === "code_inline")
        for (const { empty, head } of state.selection.ranges)
          if (empty && head === from)
            out.push(Decoration.widget({ widget: edgeStop, side: 1 }).range(head));
    } else if (token.type === "image") {
      // A replacement a plugin draws may not take a line break, so a picture whose
      // source spans lines stays source. With the caret in its source the picture
      // stays drawn after it, so reaching the source adds its line and takes no
      // picture away from the page.
      if (said !== "" || state.doc.sliceString(from, to).includes("\n")) continue;
      const widget = new Picture(picture(String(token.attrGet("src"))), token.content);
      // In a table's cell it stands before the position after its source, so it
      // stays in that cell when the next one starts there, since anything outside
      // every cell stands in the grid as a cell of its own.
      const celled = table !== null && from >= table.from && to <= table.to;
      out.push(
        reveals(state, from, to)
          ? Decoration.widget({ widget, side: celled ? -1 : 1 }).range(to)
          : Decoration.replace({ widget }).range(from, to),
      );
    } else if (token.type === "html_inline") {
      // A task item's box (shared/markdown.js), drawn in place of its brackets.
      if (reveals(state, from, to)) add(from, to, dim);
      else
        out.push(
          Decoration.replace({
            widget: new TaskBox(token.content.includes("checked")),
          }).range(from, to),
        );
    } else if (token.type === "paragraph_open") {
      if (showsSpaces(token)) preserveSpacesUntil = to;
      eachLine(state.doc, from, to, (each) => leads.push([each.from, token.level]));
    } else if (isBlockPlacement(placement, "heading_open")) {
      // Each heading's line names its level, whose size a field that edits a
      // body in place draws it at (text-field.js). One underlined with `=` or `-` may run
      // over several lines, and its underline is a line below them.
      const face = line(`lf-md-heading lf-md-${token.tag}`);
      const underlined = !token.markup.startsWith("#");
      const words = underlined ? state.doc.lineAt(placement.markers[0][0]).from : to;
      eachLine(state.doc, from, words, (each) => {
        out.push(face.range(each.from));
        leads.push([each.from, token.level]);
      });
      // The `#`s that open it show only while the caret is in them, as an item's bullet
      // does, so reaching its words moves none of them. What closes it shows from its end
      // too, so the user sees what Backspace takes.
      placement.markers.forEach(([a, b], at) =>
        add(a, b, reveals(state, a, b, underlined || at > 0) ? dim : hide),
      );
    } else if (token.type === "hr") {
      // A rule is the line the message draws, its source on it, unseen while the
      // caret is away from it, and the spaces leading it hidden, as below.
      const rule = state.doc.lineAt(from);
      whole.add(rule.from);
      out.push(line("lf-md-rule").range(rule.from));
      const start = after(rule.from, token.level);
      const marks = start + indentation(state.doc.sliceString(start, rule.to));
      add(start, marks, hide);
      add(marks, rule.to, reveals(state, rule.from, rule.to) ? dim : unseen);
    } else if (token.type === "fence" || token.type === "code_block") {
      eachLine(state.doc, from, to, (each) => whole.add(each.from));
      if (
        isDisplayFormula(token) &&
        !reveals(state, from, end) &&
        readyFormula(token.content, true)
      ) {
        blocks.push(
          Decoration.replace({
            widget: new Formula(token.content, true),
            block: true,
          }).range(from, end),
        );
        continue;
      }
      // Each line of code keeps the indent the parser's reading of it keeps; the rest,
      // a list item's indent after its containers' markers, the rendered code drops.
      // The code's reading ends each line it holds with a break, except a last line the
      // draft's end ends, and holds none for a fence with no code. An end no fence line
      // stands for takes the padding on the code's own line.
      const markers = placement.markers ?? [];
      const { body, first: opened } = codeRows(state, placement);
      // While the caret is in it, the block shows both its fence lines' marks, and one that
      // isn't closed has no bottom, or it would seem to end in a line the caret can't
      // reach. Those lines stand for the message's code padding, and the padding keeps its
      // room with no line in it, so nothing moves.
      const shown = reveals(state, from, end);
      const unclosed = shown && markers.length === 1;
      eachLine(state.doc, from, to, (each) => {
        const first = each.from <= from;
        const last = each.to + 1 >= to;
        const ends = [
          first ? " lf-md-code-first" : "",
          first && !markers.length ? " lf-md-code-pad-start" : "",
          last ? " lf-md-code-last" : "",
          last && markers.length < 2 ? " lf-md-code-pad-end" : "",
          last && unclosed ? " lf-md-code-unclosed" : "",
        ].join("");
        const kept = body[each.number - opened];
        // A code line's rows hang from its indent, as the sent block's do
        // (marks.css, `[data-lf-pre-line]`), and the line states its hang as the
        // block's boxes do.
        out.push(
          Decoration.line({
            class: `lf-md-code-block${ends}`,
            attributes: {
              style: `--lf-code-hang: ${hangColumns(kept ?? "", state.tabSize)}`,
            },
          }).range(each.from),
        );
        if (kept === undefined) return;
        const start = after(each.from, token.level);
        const lead = indentation(state.doc.sliceString(start, each.to));
        const code = start + lead - indentation(kept);
        // Outside every item and quote, the spaces that make a line code show while the
        // caret is among them, as those before a paragraph's words do (below).
        if (token.level > 0) indent(each.from, start, code);
        else if (!reveals(state, start, code)) add(start, code, hide);
      });
      for (const [a, b] of markers) add(a, b, shown ? dim : unseen);
    } else if (token.type === "table_open") {
      // A table is a box around its rows (`box`), each row a line, laid out as the
      // message's table is. The row the caret is in shows its source in one line, as wide
      // as the box around the table.
      // The delimiter row is the rule under the head, its source unseen on it, and shown
      // in its place while the caret is there. A source too long for the field wraps, and
      // only then do the rows below move.
      const aligns = token.lfSource?.aligns ?? [];
      table = { from, to, level: token.level, aligns };
      boxes.push(
        box(from, to, token.level, { class: "lf-md-table-room" }),
        box(from, to, token.level + 0.5, { class: "lf-md-table" }),
      );
      const rule = state.doc.line(state.doc.lineAt(from).number + 1);
      const shown = reveals(state, rule.from, rule.to);
      out.push(
        line(
          `lf-md-table-row lf-md-table-rule${shown ? " lf-md-shows-source" : ""}`,
        ).range(rule.from),
      );
      leads.push([rule.from, token.level]);
      runs.push(rowRoom.range(rule.from, rule.to), rowSource.range(rule.from, rule.to));
      add(after(rule.from, token.level), rule.to, shown ? dim : unseen);
    } else if (isBlockPlacement(placement, "tr_open") && table && from < table.to) {
      // A row's cells are the source between its `|`s the renderer's split found
      // (shared/markdown.js), each drawn from the `|` before it to the next cell's, the
      // first from the line's start and the last to its end, so the cells cover the
      // line. The cells past the head's count, which the message drops, are hidden in
      // the last column, and a row the split found no cell in, as one holding only a
      // `|`, is one cell of its source.
      const row = state.doc.lineAt(from);
      const { aligns, level } = table;
      const head = row.from === table.from ? " lf-md-table-head" : "";
      leads.push([row.from, level]);
      // A row the field reads a bare last line as holding (`read`) stands past the
      // draft's end.
      const at = (n: number) => Math.min(n, row.to);
      const spans = placement.markers.map(([a, b]) => [at(a), at(b)] as const);
      const cells = spans.slice(0, aligns.length);
      const pipe = (at: number) => state.sliceDoc(at, at + 1) === "|";
      if (row.from < row.to && reveals(state, row.from, row.to)) {
        out.push(line(`lf-md-table-row lf-md-shows-source${head}`).range(row.from));
        out.push(
          Decoration.widget({
            widget: new DrawnCells(
              aligns
                .map((_, column) => state.sliceDoc(...(cells[column] ?? [0, 0])).trim())
                .map((words) => words.replaceAll("\\|", "|"))
                .join("\n"),
              aligns.map((align) => cellClass(alignment(align))).join("\n"),
            ),
            side: 1,
          }).range(row.to),
        );
        runs.push(rowRoom.range(row.from, row.to), rowSource.range(row.from, row.to));
        for (const [a, b] of spans) {
          if (pipe(a - 1)) add(a - 1, a, dim);
          if (b === spans.at(-1)?.[1] && pipe(b)) add(b, b + 1, dim);
          for (const { index } of state.sliceDoc(a, b).matchAll(/\\\|/g))
            add(a + index, a + index + 1, dim);
        }
        continue;
      }
      // A row short of cells has none in the last column, whose cells end at the
      // table's edge.
      const short = spans.length < aligns.length ? " lf-md-table-short" : "";
      const start = after(row.from, level);
      out.push(line(`lf-md-table-row${head}${short}`).range(row.from));
      if (!cells.length && row.from < row.to) {
        runs.push(cellFaces.start.range(row.from, row.to));
        add(start, row.to, unseen);
      }
      cells.forEach(([a, b], column) => {
        const opens = pipe(a - 1) ? a - 1 : a;
        const last = column === cells.length - 1;
        const cellFrom = column === 0 ? row.from : opens;
        const cellTo = last ? row.to : (cells[column + 1]?.[0] ?? b + 1) - 1;
        if (cellFrom < cellTo)
          runs.push(cellFaces[alignment(aligns[column])].range(cellFrom, cellTo));
        // White space the parser trims from the row's ends that the spaces the field
        // hides (`leads`) leave, such as a non-breaking space.
        if (column === 0)
          add(start + indentation(state.sliceDoc(start, opens)), opens, hide);
        const text = state.sliceDoc(a, b);
        const from = a + text.length - text.trimStart().length;
        add(opens, from, opens < a ? unseenPipe : hide);
        add(a + text.trimEnd().length, last ? row.to : b, hide);
        // A `\` before a `|` in the words keeps the `|` from parting cells.
        for (const { index } of text.matchAll(/\\\|/g))
          add(a + index, a + index + 1, hide);
      });
    } else if (isBlockPlacement(placement, "blockquote_open")) {
      boxes.push(box(from, to, token.level, { class: "lf-md-quote" }));
      held.push({ from, to, level: token.level, kind: "quote" });
      for (const [a, b] of placement.markers) {
        const line = state.doc.lineAt(a).from;
        open({
          from: a,
          to: b,
          kind: "quote",
          level: token.level,
          line,
        });
        leads.push([line, token.level]);
      }
    } else if (item && isBlockPlacement(placement, "list_item_open")) {
      const { depth, number, end: stop } = item;
      // An item's later lines stand under its words, their indent in the gap beside them
      // (`indent`): a paragraph's whole indent, and in code what the code's reading drops
      // (above). A nested item, read after its parent, takes its own lines.
      const head = state.doc.lineAt(from);
      const [at, end] = placement.markers[0];
      // The marker's own indent goes with it, after the markers of the containers that
      // open the line before it.
      const start = Math.max(
        at - trailingIndentation(head.text.slice(0, at - head.from)),
        after(head.from, token.level),
      );
      eachLine(state.doc, head.to + 1, stop, (each) =>
        leads.push([each.from, token.level]),
      );
      const kind =
        number === null ? BULLETS[Math.min(depth, BULLETS.length) - 1] : "lf-md-number";
      if (reveals(state, start, end, false))
        plain.set(head.from, plain.get(head.from) ?? quoteAt(start));
      held.push({
        from: head.from,
        to: stop,
        level: token.level,
        kind: "item",
        attributes: {
          class: `lf-md-item lf-md-listed ${kind}`,
          ...(number !== null && { style: `counter-set: list-item ${number}` }),
        },
      });
      open({
        from: start,
        to: end,
        kind: "item",
        level: token.level,
        line: head.from,
      });
    }
  }
  const caret = state.doc.lineAt(state.selection.main.head);
  const quote = quoteAt(caret.from);
  const begun = after(caret.from, quote + 1);
  if (
    !plain.has(caret.from) &&
    !whole.has(caret.from) &&
    STARTED.test(state.sliceDoc(begun, caret.to)) &&
    reveals(state, begun, caret.to)
  )
    plain.set(caret.from, quote);
  // An item's box, parted round the lines in it drawn as typed.
  for (const { from, to, level, attributes } of held) {
    if (!attributes) continue;
    let start = from;
    const part = (end: number) => {
      if (start < end)
        boxes.push(
          box(start, end, level, start === from ? attributes : { class: "lf-md-item" }),
        );
    };
    eachLine(state.doc, from, to, (each) => {
      if (!typed(each.from, level)) return;
      part(each.from);
      start = each.to + 1;
    });
    part(to);
  }
  // The spaces that lead a line, after its containers' markers, the message drops: an
  // item's indent on its later lines, and those before a paragraph's words, a heading's or
  // a quote's marker. Inside an item or a quote they stand in the gap beside the words, as
  // a marker does, so the caret goes through them and moves no word. Outside, where there
  // is no gap, they are hidden but while the caret is among them, since a fourth makes the
  // line code. A nested item's own line keeps its indent in its marker.
  const indents = new Set();
  for (const [from, level] of leads) {
    if (typed(from, level)) continue;
    if (whole.has(from)) continue;
    const start = after(from, level);
    if (indents.has(start)) continue;
    if (opening.get(from)?.some((m) => m.kind === "item" && m.from === start)) continue;
    indents.add(start);
    const end = start + indentation(state.sliceDoc(start, state.doc.lineAt(from).to));
    if (level > 0) indent(from, start, end);
    else if (!reveals(state, start, end)) add(start, end, hide);
  }
  // The markers that open a line stand, in order, in the insets of the containers they
  // open, right to left from the line's words, unseen while the caret is away, so
  // revealing a quote's moves no word. A container the line stands in without a marker, as
  // a quote's lazy line and an item's later line do, keeps its inset after the markers
  // of the containers outside it.
  // `held` is in source order, so those holding a line are the ones still open there.
  let reached = 0;
  const around: typeof held = [];
  for (const [line, markers] of [...opening].sort(([a], [b]) => a - b)) {
    for (; reached < held.length && held[reached]!.from <= line; reached++)
      around.push(held[reached]!);
    for (let at = around.length; at--;)
      if (around[at]!.to <= line) around.splice(at, 1);
    const groups: Marker[][] = [];
    for (const marker of markers.sort((a, b) => a.from - b.from)) {
      if (marker.kind === "item" && typed(line, marker.level)) {
        add(marker.from, marker.to, dim);
        continue;
      }
      const run = groups.at(-1);
      if (marker.kind !== "indent" && run && marker.from === run.at(-1)!.to)
        run.push(marker);
      else groups.push([marker]);
    }
    const unmarked = around
      .filter(
        (c) =>
          !(c.kind === "item" && typed(line, c.level)) &&
          !markers.some((m) => m.level === c.level),
      )
      .sort((a, b) => a.level - b.level);
    for (const run of groups) {
      runs.push(markerRun.range(run[0]!.from, run.at(-1)!.to));
      for (const { from, to, kind } of run) {
        const shown = kind === "quote" && reveals(state, from, to);
        out.push((shown ? shownQuoteMarker : unseenMarkers[kind]).range(from, to));
      }
      for (const container of unmarked) {
        const outside = run.findLast((m) => m.level < container.level);
        if (outside) out.push(insets[container.kind].range(outside.to));
      }
    }
  }
  // A link's definition is a line of space in the body (shared/markdown.js,
  // `blank_lines`), so each of its lines stands one row tall while the caret is away
  // from it, its words cut at the field's edge, and wraps with the caret on it,
  // moving the rows below on a line the caret seldom visits, as a table's delimiter
  // row does.
  for (const { token, from, to } of placed)
    if (
      token.type === "reference_definition" &&
      !reveals(state, from, state.doc.lineAt(Math.max(from, to - 1)).to)
    )
      eachLine(state.doc, from, to, (each) => out.push(oneRow.range(each.from)));
  return {
    decorations: Decoration.set(out, true),
    blocks: Decoration.set(blocks, true),
    runs: Decoration.set(runs, true),
    boxes: BlockWrapper.set(boxes, true),
    needsFormulas,
  };
}

// The styling is taken again when the reading or the selection changes, except while the
// mouse button is down (`press`): a press or a drag reads where the pointer is in the
// words as they stand, so drawing the source under it would send the selection on from
// the character pressed to whatever came to stand there. A drag by touch, which sends no
// button, holds the drawing by its own selection. A run of markers holds its markers,
// even one with the same range, and a tab is as wide as the message draws it (eight
// columns).
const press = StateEffect.define<boolean>();
const formulasLoaded = StateEffect.define<null>();
// What letting go of the button does: the drawing catches up with the selection, and a
// press or a drag past a line's last words takes in the hidden syntax that closes them,
// such as a link's address, so what is typed next follows the link.
function released(view: EditorView, { clientX }: MouseEvent): TransactionSpec {
  const effects = press.of(false);
  const { doc, selection } = view.state;
  const { anchor, head, empty } = selection.main;
  const line = doc.lineAt(head);
  const { to } = line;
  const words = view.coordsAtPos(head, -1);
  const beyond =
    words &&
    (view.textDirectionAt(head) === Direction.LTR
      ? clientX > words.right
      : clientX < words.left);
  // In a table's row the last cell's words are the place, as they are for End.
  if (
    !beyond ||
    head === to ||
    closingAfter(view.state, head) !== to ||
    tableRow(view.state, line)
  )
    return { effects };
  return {
    effects,
    selection: { anchor: empty ? to : anchor, head: to },
    userEvent: "select.pointer",
  };
}
const previewPlugin = ViewPlugin.define(
  (view) => {
    let release: AbortController | null = null;
    const ensureFormulas = (current: EditorView) => {
      if (!current.state.field(livePreview).needsFormulas) return;
      void loadFormulas().then((ok) => {
        if (ok && current.state.field(livePreview).needsFormulas)
          current.dispatch({ effects: formulasLoaded.of(null) });
      });
    };
    ensureFormulas(view);
    return {
      // The press that makes a double one selects a word, which holds the drawing by
      // itself. Firefox has selected its own word by then, and any transaction here would
      // have CodeMirror read that in place of the word the first press chose.
      pressed(count: number) {
        release?.abort();
        release = new AbortController();
        if (count === 1) view.dispatch({ effects: press.of(true) });
        addEventListener("mouseup", (event) => view.dispatch(released(view, event)), {
          once: true,
          signal: release.signal,
        });
      },
      update(update) {
        ensureFormulas(update.view);
      },
      destroy() {
        release?.abort();
      },
    };
  },
  {
    eventObservers: {
      mousedown(event) {
        if (event.button === 0) this.pressed(event.detail);
      },
      // A press can end with no release here: words dragged to another place and a
      // context menu take it, and so does another field taking up this one's state.
      keydown(_event, view) {
        if (view.state.field(livePreview).pressed)
          view.dispatch({ effects: press.of(false) });
      },
    },
  },
);
type Drawn = ReturnType<typeof decorate> & { pressed: boolean };
export const livePreview = StateField.define<Drawn>({
  create: (state) => ({
    ...decorate(state, state.field(reading)),
    pressed: false,
  }),
  update(drawn, tr) {
    const button = tr.effects.find((effect) => effect.is(press))?.value;
    const pressed = button ?? drawn.pressed;
    const { selection } = tr.state;
    const held =
      pressed ||
      selection.eq(tr.startState.selection) ||
      (tr.isUserEvent("select.pointer") && !selection.main.empty);
    if (
      !held ||
      button === false ||
      tr.effects.some((effect) => effect.is(formulasLoaded)) ||
      tr.docChanged ||
      tr.state.facet(options) !== tr.startState.facet(options) ||
      tr.state.field(arrived, false) !== tr.startState.field(arrived, false)
    )
      return { ...decorate(tr.state, tr.state.field(reading)), pressed };
    return pressed === drawn.pressed ? drawn : { ...drawn, pressed };
  },
  // Inline decorations are provided as view functions, as a ViewPlugin's are, so they
  // never shape CodeMirror's height map (a direct set would leave a replaced picture's
  // line one text line tall). A display formula, and an inline one that crosses a line
  // break, replace whole lines, which CodeMirror takes only from a set provided
  // directly (`blocks`).
  provide: (field) => [
    EditorView.decorations.of((view) => view.state.field(field).decorations),
    EditorView.bidiIsolatedRanges.of((view) => view.state.field(field).decorations),
    EditorView.decorations.from(field, (value) => value.blocks),
    EditorView.outerDecorations.of((view) => view.state.field(field).runs),
    EditorView.blockWrappers.of((view) => view.state.field(field).boxes),
    EditorState.tabSize.of(8),
    previewPlugin,
  ],
});

// The far end of the hidden syntax that stands at `pos` on one side: after it, what
// closes the words before it (`hide`), and before it, what opens the words that follow
// (`hideOpening`). `pos` where there is none.
const past = (
  state: EditorState,
  pos: number,
  syntax: Decoration,
  forward: boolean,
) => {
  const { decorations } = state.field(livePreview);
  let at = pos;
  for (let found = true; found;) {
    found = false;
    decorations.between(at, at, (from, to, deco) => {
      const [near, far] = forward ? [from, to] : [to, from];
      if (deco !== syntax || near !== at || far === at) return;
      at = far;
      found = true;
      return false;
    });
  }
  return at;
};
export const closingAfter = (state: EditorState, pos: number) =>
  past(state, pos, hide, true);
export const openingBefore = (state: EditorState, pos: number) =>
  past(state, pos, hideOpening, false);
