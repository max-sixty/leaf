/* Live Markdown preview decorations, block wrappers, replacement widgets, and
 * file-mode soft-break joints for a field's editor.
 *
 * The draft is read by the renderer that will send it (`field-editor-reading.js`), so
 * the preview styles the exact constructs, links, formulas, tables, quotes, list items,
 * and code blocks the message or body draws, revealing each construct's syntax by
 * `reveals` (holding current decorations while a mouse drag is in progress).
 *
 * Rejected: a class on each line for quotes and list items, which CodeMirror merges so
 * every level of a nested quote drew one rule at one inset and a code block's frame
 * replaced its quote's; and boxes for quotes alone, which put a quote's rule outside the
 * item holding it and the item's bullet inside the quote. Each quote and list item is a
 * ranked `BlockWrapper` box instead.
 */
import { hangColumns } from "../../lib/syntax-tokens.js";
import { formulaElement, formulasReady, loadFormulas } from "../../lib/formulas.js";
import { opensElsewhere } from "../../base/links.js";
import { isBlockPlacement } from "../../lib/markdown.js";
import { isCanonicalMediaUrl, scopedMediaUrl } from "../../records/media.js";
import {
  codeRows,
  container,
  eachLine,
  indentation,
  isCode,
  itemEnd,
  lastLine,
  opened,
  readLists,
  reveals,
  shownSpan,
  trailingIndentation,
  type FieldReading,
  type ListItem,
  type PlacedTokens,
  type Placement,
} from "./field-editor-reading.js";
import type { EditorState, Line, Range } from "@codemirror/state";
import type { BlockWrapper, Decoration, EditorView } from "@codemirror/view";
import type * as CodeMirror from "/vendor/codemirror.esm.js";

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

/** Build the live preview and file-mode soft-break `joints` StateFields. */
export function createFieldPreview(
  {
    EditorView,
    EditorState,
    StateEffect,
    StateField,
    ViewPlugin,
    WidgetType,
    Decoration,
    BlockWrapper,
  }: typeof CodeMirror,
  { message, reading, showsSpaces }: FieldReading,
) {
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
  // A container's marker in its source, a quote's `>` or an item's bullet or number,
  // unseen or shown, and the run of them that opens a line (`decorate`), which holds the
  // room kept at its end.
  const markerFace = (kind: "quote" | "item") => ({
    hidden: Decoration.mark({
      class: `lf-md-marker lf-md-${kind}-marker lf-md-unseen`,
      attributes: { "aria-hidden": "true" },
    }),
    shown: Decoration.mark({
      class: `lf-md-marker lf-md-${kind}-marker lf-md-mark`,
    }),
  });
  const markerFaces = { quote: markerFace("quote"), item: markerFace("item") };
  const markerRun = Decoration.mark({
    class: "lf-md-markers",
    inclusiveEnd: true,
  });
  // A cell's `|`, unseen or shown, taking no room: the one opening a cell stands in the
  // padding before its words, and the one closing a row after them.
  const pipeFace = (side: "open" | "close") => ({
    hidden: Decoration.mark({
      class: `lf-md-pipe lf-md-pipe-${side} lf-md-unseen`,
      attributes: { "aria-hidden": "true" },
    }),
    shown: Decoration.mark({ class: `lf-md-pipe lf-md-pipe-${side} lf-md-mark` }),
  });
  const pipeFaces = { open: pipeFace("open"), close: pipeFace("close") };
  // A table's cell, a grid item of its row (`decorate`), aligned as its column's
  // delimiter says, and marked where it stands in the table's last column, which keeps
  // the table's edge room after it. It holds every character of its stretch of the
  // row, and the hidden spaces at its ends, since anything outside every cell would
  // stand in the grid as a cell of its own.
  const cellFace = (align: string, end: boolean) =>
    Decoration.mark({
      class: `lf-md-cell lf-md-align-${align}${end ? " lf-md-cell-end" : ""}`,
      inclusive: true,
    });
  const cellFaces = {
    start: [cellFace("start", false), cellFace("start", true)],
    center: [cellFace("center", false), cellFace("center", true)],
    right: [cellFace("right", false), cellFace("right", true)],
  } as const;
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
  // nests, or the item's number in its list; one whose source marker shows wears none.
  // A box takes the lines that start in its range, including one starting at its end,
  // so it ends on its last line's break. CodeMirror carries a box on into a later one
  // that equals it, so each names its level, and a container is ranked outside its
  // contents.
  const BULLETS = ["lf-md-disc", "lf-md-circle", "lf-md-square"];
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
    code_inline: Decoration.mark({ tagName: "code" }),
    em_open: Decoration.mark({ tagName: "em" }),
    strong_open: Decoration.mark({ tagName: "strong" }),
    s_open: Decoration.mark({ tagName: "s" }),
  };

  // A picture's syntax, while the caret is away, is the picture the message shows for it,
  // from the source the parser resolved, a reference's included, at the address the
  // renderer gives page media (records/page-markdown.js, `pageLinks`). A press on it puts the
  // caret in its source.
  class Picture extends WidgetType {
    declare src: string;
    declare alt: string;

    constructor(src: string, alt: string) {
      super();
      this.src = isCanonicalMediaUrl(src) ? scopedMediaUrl(src) : src;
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
  // it on the same line, and lets the icon inherit `.lf-md-link`'s colour. Both
  // `link` and `externalLink` are inclusive so they wrap trailing `Spelled` entities.
  const externalLink = Decoration.mark({
    class: "lf-md-link",
    attributes: { part: "lf-external-mark" },
    inclusive: true,
  });
  // The character an entity names, where the message shows it. An entity widget
  // (`noBuffer: true`) reveals its source whenever the caret touches either end, so it
  // omits CodeMirror's `cm-widgetBuffer` images (which break kerning on pairs like
  // `“A”` and `V’s`); file-mode soft-break joints (`Spelled(" ")`) stay beside the
  // caret and keep their buffers.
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
    token.type === "code_inline" &&
    String(token.attrGet("class") ?? "")
      .split(/\s+/)
      .includes("language-math");
  const isDisplayFormula = (token: Placement["token"]) =>
    token.type === "fence" && token.info.trim().split(/\s+/)[0] === "math";

  // The draft's decorations, and the boxes its quotes and list items stand in.
  function decorate(state: EditorState, placed: PlacedTokens) {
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
    const items: Map<Placement, ListItem> = new Map(
      readLists(placed).items.map((item) => [item.source, item]),
    );
    const leads: [number, number][] = [];
    const whole: [number, number][] = [];
    // The table whose rows the placements after it read.
    let table: {
      from: number;
      to: number;
      level: number;
      aligns: string[];
      shown: boolean;
    } | null = null;
    const opening: {
      from: number;
      to: number;
      kind: "quote" | "item";
      level: number;
      line: number;
      shown?: boolean;
    }[] = [];
    const held: { from: number; to: number; kind: "quote" | "item"; level: number }[] =
      [];
    // Where the markers end that open the line starting at `line` for the containers
    // outside `level`: a block inside them starts on that line no earlier.
    const after = (line: number, level: number) =>
      Math.max(
        line,
        ...opening.filter((m) => m.line === line && m.level < level).map((m) => m.to),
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
    for (let placedIndex = 0; placedIndex < placed.length; placedIndex++) {
      const placement = placed[placedIndex]!;
      const { token, from, to, content, spelled, words: said } = placement;
      const item = items.get(placement);
      if (!DRAWN.has(token.type)) continue;
      if (token.type === "text" && from >= preserveSpacesUntil)
        for (const run of state.doc.sliceString(from, to).matchAll(/ {2,}/g)) {
          const [a, b] = [from + run.index, from + run.index + run[0].length];
          if (!reveals(state, a, b)) add(a, b - 1, hide);
        }
      // A block's range runs on to the next line's start, where a caret stands on
      // the line below it, so its syntax shows while the selection reaches its own
      // lines.
      const end = token.block ? state.doc.lineAt(Math.max(from, to - 1)).to : to;
      const syntax = reveals(state, from, end) ? dim : hide;
      // Source the message shows as other characters: an escape's backslash and a
      // break's are hidden, and an entity is the character it names. A pending hard
      // break at the draft's end (only present because `readSource` appends a word to
      // a bare last line) renders as a literal backslash in the saved document, so
      // keep it drawn until real text follows.
      if (!(token.type === "hardbreak" && to === state.doc.length))
        for (const [a, b, shown] of spelled ?? []) {
          const revealed = reveals(state, a, b);
          if (state.doc.sliceString(a, b).endsWith(shown))
            add(a, b - shown.length, revealed ? dim : hideOpening);
          else if (revealed) add(a, b, dim);
          else
            out.push(
              Decoration.replace({ widget: new Spelled(shown, true) }).range(a, b),
            );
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
        else if (
          token.type === "link_open" &&
          typeof token.lfSource?.url === "string"
        ) {
          if (
            !reveals(state, words[1], words[1]) &&
            opensElsewhere(token.lfSource.url) &&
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
        const widget = new Picture(String(token.attrGet("src")), token.content);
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
        // A task item's box (lib/markdown.js), drawn in place of its brackets.
        if (reveals(state, from, to)) add(from, to, dim);
        else
          out.push(
            Decoration.replace({
              widget: new TaskBox(token.content.includes("checked")),
            }).range(from, to),
          );
      } else if (token.type === "paragraph_open") {
        if (showsSpaces(state, token)) preserveSpacesUntil = to;
        else
          eachLine(state.doc, from, to, (each) => leads.push([each.from, token.level]));
      } else if (isBlockPlacement(placement, "heading_open")) {
        // Each heading's line names its level, whose size a field that edits a
        // body in place draws it at (text-field.js). A setext heading's underline is
        // a row of the words' height, which the body stands as a line of space below
        // the heading (lib/markdown.js, `blank_lines`).
        const underline = /^[=-]$/.test(token.markup);
        eachLine(state.doc, from, to, (each) => {
          if (!underline || each.to + 1 < to)
            out.push(line(`lf-md-heading lf-md-${token.tag}`).range(each.from));
          leads.push([each.from, token.level]);
        });
        for (const [a, b] of placement.markers) add(a, b, syntax);
      } else if (token.type === "hr") {
        // A rule is the line the message draws, its source on it, unseen while the
        // caret is away from it, and the spaces leading it hidden, as below.
        const rule = state.doc.lineAt(from);
        whole.push([rule.from, rule.to + 1]);
        out.push(line("lf-md-rule").range(rule.from));
        const start = after(rule.from, token.level);
        const marks = start + indentation(state.doc.sliceString(start, rule.to));
        add(start, marks, hide);
        add(marks, rule.to, reveals(state, rule.from, rule.to) ? dim : unseen);
      } else if (isCode(token)) {
        whole.push([from, to]);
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
        // a list item's indent after its containers' markers or an indented block's
        // four spaces, the rendered code drops. The code's reading ends each line it
        // holds with a break, except a last line the draft's end ends, and holds none
        // for a fence with no code. An end no fence line stands for, as at both ends of
        // an indented block, takes the padding on the code's own line.
        const markers = placement.markers ?? [];
        // Words on the opening line are the code's first line (lib/markdown.js,
        // `fence_words`), which then takes the padding its fence line stood for.
        const { body, opening, inline, first: opened } = codeRows(state, placement);
        eachLine(state.doc, from, to, (each) => {
          const first = each.from <= from;
          const last = each.to + 1 >= to;
          const ends = [
            first ? " lf-md-code-first" : "",
            first && (!markers.length || inline) ? " lf-md-code-pad-start" : "",
            last ? " lf-md-code-last" : "",
            last && markers.length < 2 ? " lf-md-code-pad-end" : "",
          ].join("");
          const kept = body[each.number - opened];
          // A code line's rows hang from its indent, as the sent block's do
          // (marks.css, `[data-lf-pre-line]`), and the line states its hang as the
          // block's boxes do.
          out.push(
            Decoration.line({
              class: `lf-md-code-block${ends}`,
              attributes: {
                "data-lf-pre-line": "",
                style: `--lf-code-hang: ${hangColumns(kept ?? "", state.tabSize)}`,
              },
            }).range(each.from),
          );
          if (kept === undefined) return;
          const start = after(each.from, token.level);
          const lead = indentation(state.doc.sliceString(start, each.to));
          add(start, start + lead - indentation(kept), hide);
        });
        // A fence's lines stand for the message's code padding, and each shows its
        // marks while the caret is on it. Marks with code beside them hide as a code
        // span's do, standing the code under the line below.
        for (const [a, b] of markers) {
          const fence = state.doc.lineAt(a);
          const away = inline && fence.from === opening.from ? hide : unseen;
          add(a, b, reveals(state, fence.from, fence.to) ? dim : away);
        }
      } else if (token.type === "table_open") {
        // A table is a grid around its rows (`box`), each row a line whose cells stand
        // in the grid's columns, so a column is as wide as its widest cell, as the
        // message's table draws it. Each `|` takes no room and is unseen while the
        // caret is away from the table, and the spaces around a cell's words, which
        // the message drops, stay hidden, so reaching the table moves no word. The
        // delimiter row is the rule under the head, its source unseen while the caret
        // is away and standing for the rule once shown.
        const aligns = token.lfSource?.aligns ?? [];
        const shown = reveals(
          state,
          from,
          state.doc.line(lastLine(state, placement)).to,
        );
        table = { from, to, level: token.level, aligns, shown };
        boxes.push(
          box(from, to, token.level, {
            class: "lf-md-table",
            style: `--lf-table-columns: ${aligns.length}`,
          }),
        );
        const rule = state.doc.line(state.doc.lineAt(from).number + 1);
        // With the caret on it, the delimiter row takes a line's height and wraps, so
        // the caret stays in sight where its source runs past the field: the rows below
        // move then, on a row the caret seldom visits.
        const editing = reveals(state, rule.from, rule.to);
        out.push(
          line(
            `lf-md-table-row lf-md-table-rule${shown ? " lf-md-shown" : ""}${editing ? " lf-md-editing" : ""}`,
          ).range(rule.from),
        );
        leads.push([rule.from, token.level]);
        add(after(rule.from, token.level), rule.to, shown ? dim : unseen);
      } else if (isBlockPlacement(placement, "tr_open") && table && from < table.to) {
        // A row's cells are the source between its `|`s the renderer's split found
        // (lib/markdown.js), each drawn from the `|` before it to the next cell's, the
        // first from the line's start and the last to its end, so the cells cover the
        // line. The cells past the head's count, which the message drops, stand in the
        // last column, hidden while the caret is away from the table, and a row the
        // split found no cell in, as one holding only a `|`, is one cell of its source.
        const row = state.doc.lineAt(from);
        const head = row.from === table.from;
        // A row short of cells is ruled across its whole width, as the message's
        // empty cells are, its cells keeping their own columns.
        const short = placement.markers.length < table.aligns.length;
        out.push(
          line(
            `lf-md-table-row${head ? " lf-md-table-head" : ""}${short ? " lf-md-table-short" : ""}`,
          ).range(row.from),
        );
        leads.push([row.from, table.level]);
        // A row the field reads a bare last line as holding (`read`) stands past the
        // draft's end.
        const at = (n: number) => Math.min(n, row.to);
        const spans = placement.markers.map(([a, b]) => [at(a), at(b)] as const);
        const { aligns, shown, level } = table;
        const cells = spans.slice(0, aligns.length);
        const surplus = spans[aligns.length];
        const face = shown ? "shown" : "hidden";
        if (!cells.length && row.from < row.to) {
          runs.push(cellFaces.start[0].range(row.from, row.to));
          add(after(row.from, level), row.to, shown ? dim : unseen);
        }
        cells.forEach(([a, b], column) => {
          const pipe = state.sliceDoc(a - 1, a) === "|" ? a - 1 : null;
          const last = column === cells.length - 1;
          const close = last && !surplus && state.sliceDoc(b, b + 1) === "|" ? b : null;
          const cellFrom = column === 0 ? row.from : (pipe ?? a);
          const cellTo = last ? row.to : (cells[column + 1]?.[0] ?? b + 1) - 1;
          if (cellFrom < cellTo)
            runs.push(
              cellFaces[alignment(aligns[column])][
                column === aligns.length - 1 ? 1 : 0
              ].range(cellFrom, cellTo),
            );
          // White space the parser trims from the row's ends that the spaces the field
          // hides (`leads`) leave, such as a non-breaking space.
          if (column === 0) {
            const start = after(row.from, level);
            add(start + indentation(state.sliceDoc(start, pipe ?? a)), pipe ?? a, hide);
          }
          if (last && close === null && !surplus) add(b, row.to, hide);
          const text = state.sliceDoc(a, b);
          const words = [
            a + text.length - text.trimStart().length,
            a + text.trimEnd().length,
          ] as const;
          if (pipe !== null) add(pipe, pipe + 1, pipeFaces.open[face]);
          add(a, words[0], hide);
          add(words[1], b, hide);
          // A `\` before a `|` in the words keeps the `|` from parting cells, and
          // shows as an escape does, hidden until the caret reaches it.
          for (const { index } of text.matchAll(/\\\|/g)) {
            const at = a + index;
            add(at, at + 1, reveals(state, at, at + 2) ? dim : hide);
          }
          if (close !== null) {
            add(close, close + 1, pipeFaces.close[face]);
            add(close + 1, row.to, hide);
          }
        });
        if (surplus) add(surplus[0] - 1, row.to, shown ? dim : hide);
      } else if (isBlockPlacement(placement, "blockquote_open")) {
        boxes.push(box(from, to, token.level, { class: "lf-md-quote" }));
        held.push({ from, to, level: token.level, kind: "quote" });
        for (const [a, b] of placement.markers) {
          const line = state.doc.lineAt(a).from;
          opening.push({
            from: a,
            to: b,
            kind: "quote",
            level: token.level,
            line,
          });
          leads.push([line, token.level]);
        }
      } else if (item) {
        const depth = item.list.depth;
        // An item's later lines stand under its words, their indent hidden as the
        // message drops it, and never revealed, so the words don't jump as the caret
        // arrives: a paragraph's whole indent, and in code what the code's reading drops
        // (above). A nested item, read after its parent, takes its own lines.
        const head = state.doc.lineAt(from);
        const [at, end] = item.markers[0];
        // The marker's own indent stands in the inset with it, after the markers of the
        // containers that open the line before it.
        const start = Math.max(
          at - trailingIndentation(head.text.slice(0, at - head.from)),
          after(head.from, token.level),
        );
        const stop = itemEnd(placed, placement, state.doc);
        eachLine(state.doc, head.to + 1, stop, (each) =>
          leads.push([each.from, token.level]),
        );
        const kind =
          item.number === null
            ? BULLETS[Math.min(depth, BULLETS.length) - 1]
            : "lf-md-number";
        const shown = reveals(state, start, end, false);
        boxes.push(
          box(
            head.from,
            stop,
            token.level,
            shown
              ? { class: "lf-md-item" }
              : {
                  class: `lf-md-item lf-md-listed ${kind}`,
                  ...(item.number !== null && {
                    style: `counter-set: list-item ${item.number}`,
                  }),
                },
          ),
        );
        held.push({ from: head.from, to: stop, level: token.level, kind: "item" });
        opening.push({
          from: start,
          to: end,
          kind: "item",
          shown,
          level: token.level,
          line: head.from,
        });
      }
    }
    // The spaces that lead a line, after its containers' markers, the message drops: an
    // item's indent on its later lines, and the spaces before a heading's words, a
    // quote's marker, or a paragraph's words in either (`showsSpaces`). They stay hidden, never revealed, so the
    // words don't jump as the caret arrives or leaves. A nested item's own line keeps
    // its indent in its marker.
    const indents = new Set();
    for (const [from, level] of leads) {
      if (whole.some(([a, b]) => from >= a && from < b)) continue;
      const start = after(from, level);
      if (indents.has(start)) continue;
      if (opening.some((m) => m.kind === "item" && m.line === from && m.from === start))
        continue;
      indents.add(start);
      const { to } = state.doc.lineAt(from);
      add(start, start + indentation(state.doc.sliceString(start, to)), hide);
    }
    // The markers that open a line stand, in order, in the insets of the containers they
    // open, right to left from the line's words, unseen while the caret is away, so
    // revealing one moves no word. A container the line stands in without a marker, as
    // a quote's lazy line and an item's later line do, keeps its inset after the markers
    // of the containers outside it.
    opening.sort((a, b) => a.from - b.from);
    type Marker = (typeof opening)[number];
    const groups: { first: Marker; last: Marker; markers: Marker[] }[] = [];
    for (const marker of opening) {
      const prior = groups.at(-1);
      if (prior && marker.from === prior.last.to) {
        prior.last = marker;
        prior.markers.push(marker);
      } else groups.push({ first: marker, last: marker, markers: [marker] });
    }
    for (const { first, last, markers: run } of groups) {
      runs.push(markerRun.range(first.from, last.to));
      for (const { from, to, kind, shown } of run) {
        const faces = markerFaces[kind];
        out.push(
          ((shown ?? reveals(state, from, to)) ? faces.shown : faces.hidden).range(
            from,
            to,
          ),
        );
      }
      const { line } = first;
      for (const container of held
        .filter(
          (c) =>
            c.from <= line &&
            line < c.to &&
            !opening.some((m) => m.line === line && m.level === c.level),
        )
        .sort((a, b) => a.level - b.level)) {
        const outside = run.findLast((m) => m.level < container.level);
        if (outside) out.push(insets[container.kind].range(outside.to));
      }
    }
    // A link's definition is a line of space in the body (lib/markdown.js,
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

  // A field that edits a Markdown body in place reads its words as the body does, as a
  // file (lib/markdown.js, `renderMarkdown`), where a line break among a paragraph's words,
  // in a code span or a link's destination as anywhere else, is a space, and only a
  // hard break's is a line. Each such break, with the spaces ending its line and the
  // next line's markers and indent, stands as one space the caret steps over, and
  // deleting it joins the words, so a paragraph wrapped for a wider editor wraps to the
  // field as it does in the body. It is never revealed, since revealing it would rewrap
  // the paragraph under the caret.
  const joint = Decoration.replace({ widget: new Spelled(" ") });
  const jointsOf = (state: EditorState) => {
    if (state.facet(message)) return Decoration.none;
    const { placed } = state.field(reading);
    const inline = placed.filter(({ token }) => !token.block);
    const hard = inline.filter(({ token }) => token.type === "hardbreak");
    const containers = placed.filter(container);
    const breaks = new Set<number>();
    for (const { from, to } of inline) {
      const text = state.sliceDoc(from, to);
      for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1))
        breaks.add(from + at);
    }
    const out = [];
    for (const at of [...breaks].sort((a, b) => a - b)) {
      if (hard.some(({ from, to }) => from <= at && at < to)) continue;
      const line = state.doc.lineAt(at);
      const next = state.doc.line(line.number + 1);
      const words = opened(next, containers);
      out.push(
        joint.range(
          at - trailingIndentation(line.text),
          words + indentation(state.sliceDoc(words, next.to)),
        ),
      );
    }
    return Decoration.set(out);
  };
  const joints = StateField.define({
    create: jointsOf,
    update: (set, tr) =>
      tr.state.field(reading) === tr.startState.field(reading) &&
      tr.state.facet(message) === tr.startState.facet(message)
        ? set
        : jointsOf(tr.state),
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => view.state.field(field)),
    ],
  });

  // The joint, in a file's reading, that stands for the line break before `line`
  // (`joints`), whose space a key takes whole; null in a message's.
  function jointBefore(state: EditorState, line: Line) {
    let found = null as { from: number; to: number } | null;
    state.field(joints).between(line.from - 1, line.from, (from, to) => {
      if (from < line.from && to >= line.from) found = { from, to };
    });
    return found;
  }

  // The draft is read by the renderer that will send it (lib/markdown.js), so the
  // preview styles exactly what the message will: the same
  // constructs, the same links. The styling is taken again when the reading or selection
  // changes, except that non-empty `select.pointer` transactions hold the current
  // decorations during mouse drags so lines do not reflow under the pointer; `mouseup`
  // settles them via `settlePointer`. A run of markers holds its markers, even one with
  // the same range, and a tab is as wide as the message draws it (eight columns).
  const settlePointer = StateEffect.define<null>();
  const formulasLoaded = StateEffect.define<null>();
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
        listen() {
          release?.abort();
          release = new AbortController();
          addEventListener(
            "mouseup",
            () => {
              if (!view.state.selection.main.empty)
                view.dispatch({ effects: settlePointer.of(null) });
            },
            { once: true, signal: release.signal },
          );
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
          if (event.button === 0) this.listen();
        },
      },
    },
  );
  const livePreview = StateField.define({
    create: (state) => decorate(state, state.field(reading).placed),
    update: (drawn, tr) =>
      tr.state.field(reading) === tr.startState.field(reading) &&
      tr.state.facet(message) === tr.startState.facet(message) &&
      !tr.effects.some(
        (effect) => effect.is(settlePointer) || effect.is(formulasLoaded),
      ) &&
      (tr.state.selection.eq(tr.startState.selection) ||
        (tr.isUserEvent("select.pointer") && !tr.state.selection.main.empty))
        ? drawn
        : decorate(tr.state, tr.state.field(reading).placed),
    // Inline decorations are provided as view functions, as a ViewPlugin's are, so they
    // never shape CodeMirror's height map (a direct set would leave a replaced picture's
    // line one text line tall). A display formula, and an inline one that crosses a line
    // break, replace whole lines, which CodeMirror takes only from a set provided
    // directly (`blocks`).
    provide: (field) => [
      EditorView.decorations.of((view) => view.state.field(field).decorations),
      EditorView.decorations.from(field, (value) => value.blocks),
      EditorView.outerDecorations.of((view) => view.state.field(field).runs),
      EditorView.blockWrappers.of((view) => view.state.field(field).boxes),
      EditorState.tabSize.of(8),
      previewPlugin,
    ],
  });

  // Where hidden syntax starts that opens what follows `pos` and ends there (`hideOpening`),
  // or `pos` where none does.
  function openingBefore(state: EditorState, pos: number) {
    let at = pos;
    for (let found = true; found;) {
      found = false;
      state.field(livePreview).decorations.between(at, at, (from, to, deco) => {
        if (deco !== hideOpening || to !== at || from >= at) return;
        at = from;
        found = true;
        return false;
      });
    }
    return at;
  }

  return { joints, jointBefore, openingBefore, livePreview };
}

export type FieldPreview = ReturnType<typeof createFieldPreview>;
