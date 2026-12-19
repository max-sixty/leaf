/* Block and list editing commands for a field's editor: Return (`newLine`),
 * Shift+Enter container continuation (`continueBlocks`), and Tab/Shift+Tab list
 * nesting and container outdenting (`nestItems`, `nest`).
 *
 * Each command reads the draft through the same Markdown renderer that sends or paints
 * it (`field-editor-reading.js`), so a new line, a continued container, or a nested
 * item lands where the message or body will read it.
 *
 * Rejected: CodeMirror's Markdown continuation, whose grammar — a second beside the
 * renderer's — read the whole draft again on every key, ended a quote or item at a
 * fence inside it, and took three presses to leave a list.
 */
import { isBlockPlacement, placedMarkdownTokens } from "../../lib/markdown.js";
import {
  BREAKS,
  LIST,
  breaksAt,
  carried,
  columns,
  constructsOf,
  container,
  crowdsAbove,
  holding,
  indentation,
  isCode,
  item,
  itemEnd,
  lastLine,
  markerOn,
  opened,
  readLists,
  shownSpan,
  trailingIndentation,
  type ContainerPlacement,
  type FieldReading,
  type ItemPlacement,
  type ListItem,
  type PlacedTokens,
  type Placement,
  type StateTarget,
} from "./field-editor-reading.js";
import type { FieldPreview } from "./field-editor-preview.js";
import type { ChangeSet, ChangeSpec, EditorState, Line, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type * as CodeMirror from "/vendor/codemirror.esm.js";

/** Tab nests the list items the selection is in under the item above each, and
 * Shift+Tab takes them out a level, as the message will read the draft (`read`), the
 * reading Shift+Enter continues by (`continueBlocks`). A nested item's marker stands
 * where the words of the item above start, so the message reads it as the next item
 * of the list already nested there, in that list's marker, or as the first of a new
 * one, numbered from 1. Taken out, it stands where its parent's marker stands, as the
 * next item of the parent's list in that list's marker, and the items after it in its
 * own list stay where they are, nested in it now. An item's later lines and the items
 * nested in it move with it, and each line keeps its quotes' `>`. Selected items move
 * together: one whose item above moves too moves as far as that one. Returns the
 * changes to `source`, none for an item with nowhere to go (the first in its list, or
 * one in no other item), or null where the selection is in no list item. Touch has
 * no Tab: typing the spaces nests an item there, as it does anywhere. */
export function nestItems(
  doc: Text,
  placed: PlacedTokens,
  from: number,
  to: number,
  deeper: boolean,
) {
  const source = doc.toString();
  const starts = [0];
  for (let at = source.indexOf("\n"); at !== -1; at = source.indexOf("\n", at + 1))
    starts.push(at + 1);
  const lineStart = (pos: number) => source.slice(0, pos).lastIndexOf("\n") + 1;
  const lineEnd = (start: number) => {
    const at = source.indexOf("\n", start);
    return at === -1 ? source.length : at;
  };
  const { groups, items } = readLists(placed);
  const end = (item: Placement) => Math.min(source.length, itemEnd(placed, item, doc));
  const within = (c: Placement, at: number) => c.from <= at && at < c.to;
  const first = lineStart(from);
  const last = to > from && lineStart(to) === to ? lineStart(to - 1) : lineStart(to);
  const holdingItem = items.filter((i) => i.from <= first && first < end(i)).at(-1);
  const chosen = items.filter(
    (i) => i === holdingItem || (i.from >= first && i.from <= last),
  );
  if (!chosen.length) return null;

  const above = (i: ListItem) => i.list.items.findLast((s) => s.from < i.from);
  const parent = (i: ListItem) => {
    const list = i.list.placement;
    return items.findLast(
      (c) => c.token.level === list.token.level - 1 && within(c, list.from),
    );
  };
  // The marker of the item after `c` in its list.
  const next = ({ token }: ItemPlacement) =>
    `${token.info && Number(token.info) + 1}${token.markup}`;
  // Where an item's line starts past the `>` of the quotes it stands in, the column
  // its marker stands at past that, its marker, and the columns from the marker to
  // its words, one for an item with none or more than four, as the renderer reads it.
  const quotes = (i: ItemPlacement) =>
    placed
      .filter((c) => isBlockPlacement(c, "blockquote_open"))
      .filter((c) => c.token.level < i.token.level && within(c, i.from));
  const base = (i: ItemPlacement, start: number) =>
    Math.max(
      start,
      ...quotes(i)
        .flatMap((q) => q.markers)
        .filter(([a]) => a >= start && a <= lineEnd(start))
        .map(([, b]) => b),
    );
  const shape = (i: ItemPlacement) => {
    const at = base(i, i.from);
    const [a, b] = i.markers[0];
    const mark = source.slice(a, b).trimEnd();
    const rest = source.slice(a + mark.length, lineEnd(i.from));
    const gap = rest.trim() ? columns(rest.slice(0, indentation(rest))) : 1;
    const lead = source.slice(at, a);
    return {
      at,
      lead,
      marker: a,
      col: columns(lead),
      mark,
      words: columns(lead) + mark.length + (gap > 4 ? 1 : gap),
    };
  };

  const changes: { from: number; to: number; insert: string }[] = [];
  const moved: { item: ItemPlacement; shift: number }[] = [];
  for (const current of chosen) {
    if (moved.some(({ item: m }) => m.from < current.from && current.from < end(m)))
      continue;
    const own = shape(current);
    // An item whose marker follows another's on its line moves only with that one.
    if (/\S/.test(own.lead)) continue;
    let col;
    let mark = own.mark;
    if (deeper) {
      const before = above(current);
      if (!before) continue;
      const along = moved.find((m) => m.item === before);
      if (along) col = own.col + along.shift;
      else {
        col = shape(before).words;
        const inside = placed.filter(
          (c) =>
            c.token.block &&
            c.token.level === before.token.level + 1 &&
            within(before, c.from),
        );
        const list = groups.find((group) => group.placement === inside.at(-1));
        if (list) mark = next(list.last);
        else if (current.token.info) mark = `1${current.token.markup}`;
      }
    } else {
      const outer = parent(current);
      if (!outer) continue;
      col = shape(outer).col;
      mark = next(outer);
    }
    const shift = col - own.col;
    // The words move as far as the marker, and as far again as the marker grows.
    const by = shift + mark.length - own.mark.length;
    changes.push(
      mark === own.mark
        ? { from: own.at, to: own.marker, insert: " ".repeat(col) }
        : {
            from: own.at,
            to: own.marker + own.mark.length,
            insert: " ".repeat(col) + mark,
          },
    );
    for (const start of starts) {
      if (start <= current.from || start >= end(current)) continue;
      const at = base(current, start);
      const lead = source.slice(at, at + indentation(source.slice(at, lineEnd(start))));
      if (at + lead.length === lineEnd(start)) continue;
      changes.push({
        from: at,
        to: at + lead.length,
        insert: " ".repeat(Math.max(0, columns(lead) + by)),
      });
    }
    moved.push({ item: current, shift });
  }
  return changes.filter(({ from, to, insert }) => source.slice(from, to) !== insert);
}

/** Build the Enter, Shift+Enter, and Tab/Shift+Tab block/list editing commands. */
export function createFieldBlocks(
  { ChangeSet, EditorSelection, isolateHistory, insertNewline }: typeof CodeMirror,
  { message, reading, lineParts, hardBreakBefore, escapedWhere }: FieldReading,
  joints: FieldPreview["joints"],
  unwrapContainers: (
    state: EditorState,
    from: number,
    to: number,
  ) => { changes: ChangeSet; narrowed: ChangeSet } | null,
) {
  // Shift+Enter in a quote or a list item begins a line in each container the caret's
  // line stands in, as the preview reads the draft (`livePreview`), which is how the
  // message will read it, a fence's code included: each quote's `>`, each item's indent,
  // and on the line holding the innermost item's marker, or on any of its lines where
  // `nextItem` asks (`newLine`), the next item's marker. Pressed
  // on a line holding nothing past its markers, outside code, it leaves the innermost
  // container. An item directly in another item outdents, as rich editors do: its line
  // becomes the next item of the list outside. Otherwise the line keeps what it holds
  // for the containers outside and becomes the blank line that parts the two blocks, or
  // the line above does where it is already bare, and the caret takes a new line in
  // them. A task's next item is an open task, and an item holding only that checkbox is
  // empty. With the caret among the markers, in no container, or on a line it would
  // leave as it stands, the press is a plain new line. The numbers of the items after a
  // new one stay as typed, since the message numbers a list from its first.
  const CHECKBOX = "[ ] ";
  const task = ({ token }: ContainerPlacement) =>
    String(token.attrGet("class")).split(" ").includes("task-list-item");
  const nextItem = (c: ContainerPlacement) =>
    `${c.token.info && Number(c.token.info) + 1}${c.token.markup} ${task(c) ? CHECKBOX : ""}`;
  function continueBlocks(view: StateTarget, next: boolean = false) {
    const { state } = view;
    const { placed } = state.field(reading);
    const { from, to } = state.selection.main;
    const line = state.doc.lineAt(from);
    const all = placed.filter(container);
    const holds = holding(state.doc, placed, line);
    const containers = all.filter(holds);
    const inner = containers.at(-1);
    if (!inner) return false;
    const code = placed.some((c) => isCode(c.token) && holds(c));
    // A line holding nothing past its markers is bare.
    const bare = (l: Line) => {
      const rest = state.sliceDoc(opened(l, all), l.to).trim();
      return !rest || `${rest} ` === CHECKBOX;
    };
    if (from < opened(line, containers)) return false;
    const outside = containers.slice(0, -1);
    let change;
    let before: { from: number; insert: string } | null = null;
    let cut: { from: number; to: number } | null = null;
    if (!code && to <= line.to && bare(line)) {
      const parent = outside.at(-1);
      const outdent = item(inner) && item(parent);
      const around = outdent ? outside.slice(0, -1) : outside;
      // What a line keeps of its markers for the containers it stays in.
      const kept = (l: Line) => {
        let text = "";
        for (const c of around) {
          const own = markerOn(c, l);
          text = own ? state.sliceDoc(l.from, own[1]) : text + carried(c);
        }
        return text;
      };
      // The same as a line of its own. Its last marker keeps the space that makes it an
      // item's, which a quote's `>` does without.
      const blank = (l: Line) => kept(l).replace(/(?<![-+*.)])[ \t]+$/, "");
      const above = line.number > 1 && state.doc.line(line.number - 1);
      change = outdent
        ? { from: line.from, to: line.to, insert: kept(line) + nextItem(parent) }
        : above && bare(above)
          ? {
              from: above.from,
              to: line.to,
              insert: `${blank(above)}\n${kept(line)}`,
            }
          : {
              from: line.from,
              to: line.to,
              insert: `${blank(line)}\n${around.map(carried).join("")}`,
            };
    } else {
      const marker =
        item(inner) && (next || inner.from === line.from) && !code
          ? nextItem(inner)
          : carried(inner);
      // At a task's words its box goes with them, and the item opened above is plain:
      // an empty task item shows its brackets. Words selected there go.
      const box = placed.find(
        ({ token, from: a, to: b }) =>
          token.type === "html_inline" &&
          b <= from &&
          !state.sliceDoc(opened(line, containers), a).trim() &&
          !state.sliceDoc(b, from).trim(),
      );
      const moves = box !== undefined && marker !== carried(inner);
      const insert = `\n${outside.map(carried).join("")}${moves ? marker.replace(CHECKBOX, "") : marker}`;
      change = moves ? { from: box.from, to: box.from, insert } : { from, to, insert };
      if (moves && from < to) cut = { from, to };
      // Only a Markdown file needs a gap to keep an empty first item out of the
      // preceding paragraph. In messages the marker and its space open the list.
      const paragraphAbove =
        !state.facet(message) &&
        line.number > 1 &&
        placed.some(
          ({ token, from: a, to: b }) =>
            token.type === "paragraph_open" &&
            a < line.from &&
            line.from <= b &&
            !holds({ token, from: a, to: b }),
        );
      if (
        marker !== carried(inner) &&
        paragraphAbove &&
        placed.some((c) => LIST.test(c.token.type) && c.from === line.from) &&
        !state.sliceDoc(opened(line, containers), change.from).trim()
      )
        before = {
          from: line.from,
          insert: `${outside.map(carried).join("").trimEnd()}\n`,
        };
    }
    if (!cut && state.sliceDoc(change.from, change.to) === change.insert) return false;
    const changes = state.changes([before, change, cut].filter((c) => c !== null));
    view.dispatch(
      state.update({
        changes,
        selection: { anchor: changes.mapPos(to, 1) },
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
    return true;
  }

  // Return in a field that reads as a file splits or opens blocks with the blank-line
  // gap the body draws (`data-lf-gap`, via `crowdsAbove`), carrying container markers;
  // Shift+Enter (`hard = true`) writes a hard line break inside a paragraph (whether
  // between words as `\` or at a paragraph's end as two trailing spaces, in a list item
  // or quote as well).
  // - Among a paragraph's words, Return splits into two paragraphs (or two list items
  //   in a list), trimming horizontal spaces around the break and escaping any
  //   block-opening mark left at the new line's start (`escapedWhere`). Inside an
  //   inline construct such as emphasis or a link where a blank line would break
  //   syntax, Return falls back to a hard break, as Shift+Enter writes directly
  //   (keeping spaces beside it so Backspace gives the words back).
  // - Touching a hard break — active, or a pending two-space break on an empty line
  //   opened by Shift+Enter at a paragraph's end (`hardBreakBefore`) — from the spaces
  //   before its mark to the words on the line after it, Return or Shift+Enter promotes
  //   the break into a paragraph break where syntax allows (leaving it unchanged inside
  //   emphasis or a link).
  // - At an empty ATX heading, Return clears the heading to a plain paragraph. At the
  //   start of a paragraph (outside a list item), Return inserts one blank line above
  //   it and keeps the caret with the paragraph; at the start of any other block, it
  //   puts the caret in that new line above; in a list item, `continueBlocks` opens an
  //   empty item above or exits a bare item.
  // - In a heading's words, Return splits the trailing words into a paragraph below,
  //   and at the end of a heading, rule, closing fence, table, or HTML block, Return
  //   opens a paragraph below with whichever separator keeps it apart from the block
  //   above (`crowdsAbove`), or the next item in a list for non-code blocks.
  // - Where the caret has shown words on one side only, with inline markup between,
  //   or inside a sealed construct (code span, image, or heading link/image), Return
  //   acts past the markup so Undo puts the caret back where it stood.
  function newLine(view: StateTarget, hard: boolean = false): boolean {
    const { state } = view;
    if (state.readOnly) return false;
    if (state.facet(message)) return insertNewline(view);
    const { from, to } = state.selection.main;
    const { placed } = state.field(reading);
    const put = (changes: ChangeSpec, anchor: number) => (
      view.dispatch(
        state.update(
          { changes, selection: { anchor } },
          { scrollIntoView: true, userEvent: "input" },
        ),
      ),
      true
    );
    const trimBefore = (at: number) => {
      const bound = lineParts(state, state.doc.lineAt(at)).markers;
      return at - trailingIndentation(state.sliceDoc(Math.min(bound, at), at));
    };
    // Act as though the caret stood at `at`.
    const actAt = (at: number): boolean =>
      newLine(
        {
          state: state.update({ selection: { anchor: at } }).state,
          dispatch: (tr) =>
            view.dispatch(
              state.update({
                changes: tr.changes,
                selection: tr.newSelection,
                scrollIntoView: true,
                userEvent: "input",
              }),
            ),
        },
        hard,
      );
    const parts = lineParts(state, state.doc.lineAt(from));
    const { block } = parts;
    // A second break beside a hard break would stand alone on its line as `\`.
    const touched = (pos: number) => {
      const posLine = state.doc.lineAt(pos);
      const beforeLine = hardBreakBefore(state, posLine);
      if (beforeLine && pos <= lineParts(state, posLine).words) return beforeLine;
      const afterLine =
        posLine.number < state.doc.lines
          ? hardBreakBefore(state, state.doc.line(posLine.number + 1))
          : undefined;
      return afterLine && trimBefore(afterLine.from) <= pos ? afterLine : undefined;
    };
    const first = touched(from);
    const last = from === to ? first : touched(to);
    if (first || last) {
      const start = first ? trimBefore(first.from) : trimBefore(from);
      const next = last ? lineParts(state, state.doc.lineAt(last.to)) : null;
      const end = next
        ? next.words
        : to + indentation(state.sliceDoc(to, state.doc.lineAt(to).to));
      const owner = next?.containers.length
        ? next
        : lineParts(state, state.doc.lineAt((last ?? first)!.from));
      const carry = owner.containers.map(carried).join("");
      const insert = `\n${carry.trimEnd()}\n${carry}`;
      const anchor = start + insert.length;
      const made = escapedWhere(
        state,
        state.changes({ from: start, to: end, insert }),
        anchor,
      );
      if (made) return put(made.changes, anchor);
      return true;
    }
    const heading =
      block && isBlockPlacement(block, "heading_open") ? block : undefined;
    const setext = heading !== undefined && /^[=-]$/.test(heading.token.markup);
    const opens =
      block !== undefined && state.doc.lineAt(block.from).number === parts.line.number;
    // An empty ATX heading clears back to a plain paragraph on Return.
    if (
      from === to &&
      heading &&
      !setext &&
      parts.words === parts.end &&
      from >= parts.markers
    )
      return put({ from: parts.markers, to: parts.line.to }, parts.markers);
    if (from === to && block) {
      if (
        opens &&
        parts.markers <= from &&
        from <= parts.words &&
        !parts.bare &&
        !parts.containers.some(item)
      ) {
        const para = block.token.type === "paragraph_open";
        const raw = parts.containers.map(carried).join("");
        const carry = para ? raw.trimEnd() : raw;
        const insert = `${carry}\n`;
        return put(
          { from: parts.line.from, insert },
          para ? from + insert.length : parts.line.from + carry.length,
        );
      }
      // A setext heading's underline is the heading's end wherever the caret stands in it.
      if (
        parts.marks &&
        ((setext && !opens) || parts.words < from) &&
        from < parts.line.to
      )
        return actAt(parts.line.to);
    }
    if (
      from === to &&
      block?.token.type === "paragraph_open" &&
      parts.first &&
      from < parts.words
    )
      return actAt(parts.words);
    const paragraph =
      block?.token.type === "paragraph_open" && to <= block.to ? block : undefined;
    // A paragraph's or a heading's inline source, with a task's box, which opens its
    // item's line, left to the markers, and the spaces beside its words.
    const words = paragraph ?? (heading && to <= heading.to ? heading : undefined);
    const inline = words
      ? placed.filter(
          ({ token, from: a, to: b }) =>
            !token.block &&
            token.type !== "softbreak" &&
            token.type !== "html_inline" &&
            a >= words.from &&
            b <= words.to,
        )
      : [];
    const before = inline.some(
      ({ from: a, to: b }) =>
        a < from && /\S/.test(state.sliceDoc(a, Math.min(b, from))),
    );
    const after = inline.some(
      ({ from: a, to: b }) => b > to && /\S/.test(state.sliceDoc(Math.max(a, to), b)),
    );
    if (from === to && (before || after)) {
      const parting = words?.token.type === "heading_open";
      const constructs = inline.flatMap((c) => constructsOf(state, c));
      if (
        parting &&
        inline.some(
          ({ token, from: a, to: b }) =>
            a < from &&
            from < b &&
            (token.type === "link_open" || token.type === "image"),
        )
      )
        return actAt(
          Math.max(
            ...constructs.filter(([a, b]) => a < from && from < b).map(([, b]) => b),
          ),
        );
      // A delimiter the parser kept as text, as each `*` of `**`, shows nothing, and
      // code shows what stands between its backticks (`shownSpan`).
      const shown = inline.flatMap((c) =>
        c.token.nesting !== 0 ||
        c.token.type === "hardbreak" ||
        (c.token.content === "" && c.token.type !== "image")
          ? []
          : [shownSpan(state, c)],
      );
      const shownBefore = shown.some(
        ([a, b]) => a < from && /\S/.test(state.sliceDoc(a, Math.min(b, from))),
      );
      const shownAfter = shown.some(
        ([a, b]) => b > to && /\S/.test(state.sliceDoc(Math.max(a, to), b)),
      );
      let edge =
        before && !shownBefore && shownAfter
          ? Math.min(...inline.map(({ from: a }) => a))
          : after && shownBefore && !shownAfter
            ? Math.max(...inline.map(({ to: b }) => b))
            : from;
      // Among words on both sides, at the start of a construct's words or among the
      // markup opening them, the break goes before the construct, and at their end
      // after it, the innermost first. A heading's break parts it into two blocks,
      // which no construct spans. For other constructs there, and inside code or a
      // picture elsewhere, a break among the words goes to the nearer end.
      for (let moved = edge === from; moved;) {
        moved = false;
        for (const [start, end, a, b, sealed] of constructs) {
          const out =
            start < edge && edge <= a
              ? start
              : b <= edge && edge < end
                ? end
                : (sealed || parting) && a < edge && edge < b
                  ? edge - a <= b - edge
                    ? start
                    : end
                  : edge;
          moved ||= out !== edge;
          edge = out;
        }
      }
      if (edge !== from) return actAt(edge);
    }
    const line = state.doc.lineAt(from);
    const holds = holding(state.doc, placed, line);
    const containers = placed.filter(container).filter(holds);
    const inner = containers.at(-1);
    const prefix = containers.map(carried).join("");
    const gap = `\n${prefix.trimEnd()}\n${prefix}`;
    const separator = (at: number) => {
      const probe = state
        .changes({ from: at, insert: `\n${prefix}x` })
        .apply(state.doc);
      const start = at + 1 + prefix.length;
      return crowdsAbove(
        placedMarkdownTokens(probe.toString(), false),
        probe.lineAt(start),
        start,
      )
        ? gap
        : `\n${prefix}`;
    };
    const underline = heading?.markers.find(([a]) => a > line.to);
    if (heading && from === to && from >= parts.end && (underline || from < line.to))
      return actAt(underline ? state.doc.lineAt(underline[0]).to : line.to);
    const openCode =
      block !== undefined && isCode(block.token) && !(parts.marks && !opens);
    const blockEnd =
      from === to &&
      block !== undefined &&
      !paragraph &&
      !openCode &&
      from === line.to &&
      line.number === lastLine(state, block);
    if (
      inner &&
      (item(inner) ? !before || (!after && !hard) : !before && !blockEnd) &&
      !(blockEnd && isCode(block.token)) &&
      continueBlocks(view, true)
    )
      return true;
    // At the end of a heading, rule, closing fence, table, or HTML block, open a
    // paragraph below with the separator the renderer needs.
    if (blockEnd) {
      const cutFrom = heading && !parts.marks ? trimBefore(from) : from;
      const insert = separator(from);
      return put({ from: cutFrom, to: from, insert }, cutFrom + insert.length);
    }
    // Inside a heading, the words after the break open a paragraph below it, past a
    // setext heading's underline or closing `#`s.
    if (heading && from === to && from > parts.words) {
      const close = underline ? state.doc.lineAt(underline[0]) : line;
      const end = underline ? close.from - 1 : Math.max(from, parts.end);
      const cutFrom = trimBefore(from);
      const rest = state.sliceDoc(from, end);
      const restWords = rest.slice(indentation(rest));
      const sep = separator(close.to);
      const start = close.to - (end - cutFrom) + sep.length;
      const moved = state.changes([
        { from: cutFrom, to: end },
        { from: close.to, insert: `${sep}${restWords}` },
      ]);
      // The words open a paragraph of their own below the heading, with a blank line
      // after them where the line below would otherwise take them in (`keeps`). Where
      // neither reads as before, as where the words left in the heading would read as
      // a table's header row over its underline, Return changes nothing.
      const changes =
        escapedWhere(state, moved, start)?.changes ??
        escapedWhere(
          state,
          moved.compose(
            ChangeSet.of(
              {
                from: moved.mapPos(close.to, 1),
                insert: `\n${prefix.trimEnd()}`,
              },
              moved.newLength,
            ),
          ),
          start,
        )?.changes;
      return changes ? put(changes, start) : true;
    }
    if (!before) return insertNewline(view);
    if (after) {
      let [a, b] = [from, to];
      // A joint shows as a space, which stays before a hard break.
      let space = "";
      state.field(joints).between(a, b, (jointFrom, jointTo) => {
        a = Math.min(a, jointFrom);
        b = Math.max(b, jointTo);
        space = " ";
      });
      if (!hard) {
        const start = trimBefore(a);
        const end = b + indentation(state.sliceDoc(b, state.doc.lineAt(b).to));
        const insert = item(inner)
          ? `\n${containers.slice(0, -1).map(carried).join("")}${nextItem(inner)}`
          : gap;
        const anchor = start + insert.length;
        const made = escapedWhere(
          state,
          state.changes({ from: start, to: end, insert }),
          anchor,
        );
        if (made) return put(made.changes, anchor);
      }
      // The break is the first of `BREAKS` the whole draft reads as one, and the draft
      // reads as before around it (`keeps`): words it leaves at a line's start that
      // would open a block there, as a list's marker, a `#` or a table's row does, keep
      // reading as words, their first mark escaped. Where no break does, Return changes
      // nothing.
      const broken = (mark: string) =>
        state.changes({ from: a, to: b, insert: `${space}${mark}\n${prefix}` });
      for (const mark of BREAKS) {
        const changes = broken(mark);
        const anchor = changes.mapPos(b, 1);
        const made = escapedWhere(state, changes, anchor, "", (read) =>
          breaksAt(read, anchor - prefix.length - 1),
        );
        if (made) return put(made.changes, anchor);
      }
      return true;
    }
    if (hard && paragraph) {
      const start = trimBefore(from);
      const insert = `  \n${prefix}`;
      const anchor = start + insert.length;
      const next = state.update({ changes: { from: start, to, insert } }).state;
      if (hardBreakBefore(next, next.doc.lineAt(anchor)))
        return put({ from: start, to, insert }, anchor);
    }
    view.dispatch(
      state.update(state.replaceSelection(gap), {
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
    return true;
  }

  const nest =
    (deeper: boolean): ((view: EditorView) => boolean) =>
    (view) => {
      const { state } = view;
      if (state.readOnly) return false;
      const { anchor, head, from, to } = state.selection.main;
      const { placed } = state.field(reading);
      const changes = nestItems(state.doc, placed, from, to, deeper);
      if (changes?.length) {
        view.dispatch(
          state.update({
            changes,
            scrollIntoView: true,
            userEvent: deeper ? "indent.more" : "indent.less",
            // One press is one step of undo, never joined to the typing around it.
            annotations: isolateHistory.of("full"),
          }),
        );
        return true;
      }
      if (deeper) return Boolean(changes);
      const unwrapped = unwrapContainers(state, from, to);
      if (unwrapped) {
        // Stay after a blank line inserted at a line's start (`before`), and before one
        // inserted at a line's end (`after`), keeping caret and selection on the words.
        const map = (pos: number) =>
          unwrapped.changes.mapPos(pos, pos === state.doc.lineAt(pos).from ? 1 : -1);
        view.dispatch(
          state.update({
            changes: unwrapped.narrowed,
            selection: EditorSelection.range(map(anchor), map(head)),
            scrollIntoView: true,
            userEvent: "indent.less",
            annotations: isolateHistory.of("full"),
          }),
        );
        return true;
      }
      return !state.facet(message);
    };

  return { newLine, continueBlocks, nest };
}
