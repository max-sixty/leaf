/* Block and list editing commands for a field's editor: Return (`newLine`),
 * Shift+Enter container continuation (`continueBlocks`), and Tab/Shift+Tab list
 * nesting (`nestItems`, `nest`).
 *
 * Each command reads the draft through the same Markdown renderer that sends or paints
 * it (`field-editor-reading.js`), so a new line, a continued container, or a nested
 * item lands where the message or body will read it.
 *
 * Rejected: CodeMirror's Markdown continuation, whose grammar — a second beside the
 * renderer's — read the whole draft again on every key, ended a quote or item at a
 * fence inside it, and took three presses to leave a list.
 */
import { isBlockPlacement } from "../../lib/markdown.js";
import {
  BREAKS,
  LIST,
  breaksAt,
  carried,
  columns,
  constructsOf,
  container,
  holding,
  indentation,
  isCode,
  item,
  itemEnd,
  markerOn,
  opened,
  readLists,
  readSource,
  shownSpan,
  trailingIndentation,
  type ContainerPlacement,
  type FieldReading,
  type ItemPlacement,
  type ListItem,
  type LineParts,
  type PlacedTokens,
  type Placement,
  type StateTarget,
} from "./field-editor-reading.js";
import type { FieldPreview } from "./field-editor-preview.js";
import type { Line } from "@codemirror/state";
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
  source: string,
  placed: PlacedTokens,
  from: number,
  to: number,
  deeper: boolean,
) {
  const starts = [0];
  for (let at = source.indexOf("\n"); at !== -1; at = source.indexOf("\n", at + 1))
    starts.push(at + 1);
  const lineStart = (pos: number) => source.slice(0, pos).lastIndexOf("\n") + 1;
  const lineEnd = (start: number) => {
    const at = source.indexOf("\n", start);
    return at === -1 ? source.length : at;
  };
  const { groups, items } = readLists(placed);
  const end = (item: Placement) => Math.min(source.length, itemEnd(placed, item));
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
  { ChangeSet, isolateHistory, insertNewline }: typeof CodeMirror,
  { message, reading, lineParts, hardBreakBefore, escapedWhere }: FieldReading,
  joints: FieldPreview["joints"],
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
  function continueBlocks(view: StateTarget, nextItem: boolean = false) {
    const { state } = view;
    const { placed } = state.field(reading);
    const { from, to } = state.selection.main;
    const line = state.doc.lineAt(from);
    const all = placed.filter(container);
    const holds = holding(placed, line);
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
    const task = ({ token }: ContainerPlacement) =>
      String(token.attrGet("class")).split(" ").includes("task-list-item");
    const next = (c: ContainerPlacement) =>
      `${c.token.info && Number(c.token.info) + 1}${c.token.markup} ${task(c) ? CHECKBOX : ""}`;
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
      const above = line.number > 1 && state.doc.line(line.number - 1);
      change = outdent
        ? { from: line.from, to: line.to, insert: kept(line) + next(parent) }
        : above && bare(above)
          ? {
              from: above.from,
              to: line.to,
              insert: `${kept(above).trimEnd()}\n${kept(line)}`,
            }
          : {
              from: line.from,
              to: line.to,
              insert: `${kept(line).trimEnd()}\n${around.map(carried).join("")}`,
            };
    } else {
      const marker =
        item(inner) && (nextItem || inner.from === line.from) && !code
          ? next(inner)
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
      // An empty first item can't interrupt a paragraph, which would read its marker
      // as words, so a list that follows one directly takes a blank line first.
      const paragraphAbove =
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

  // Use the ordinary code newline, including its indentation and container prefixes.
  // If the split exposes a closer, widen the delimiters in that same edit.
  function splitFence(
    view: StateTarget,
    { block, code, markers, containers }: LineParts,
  ) {
    if (!code || !block || !isBlockPlacement(block, "fence")) return false;
    const [opening, closing] = block.markers;
    const { state } = view;
    const { from, to } = state.selection.main;
    if (!opening || !closing || from < markers) return false;

    const [open] = opening;
    const [close, closeEnd] = closing;
    const closingLine = state.doc.lineAt(close).from;
    if (to > closingLine) return false;
    const { markup } = block.token;
    const runWidth = (text: string) => {
      const run = /^[ \t]*(`+|~+)[ \t]*$/.exec(text)?.[1];
      return run?.startsWith(markup) ? run.length : 0;
    };
    const target: StateTarget = {
      state,
      dispatch(tr) {
        const { changes, newDoc } = tr;
        const left = newDoc.sliceString(markers, newDoc.lineAt(markers).to);
        const line = newDoc.lineAt(tr.newSelection.main.head).text;
        const prefix = containers.map(carried).join("");
        const right =
          to < closingLine && line.startsWith(prefix) ? line.slice(prefix.length) : "";
        const indent = right.slice(0, indentation(right));
        const rightWidth =
          columns(prefix + indent) - columns(prefix) < 4 ? runWidth(right) : 0;
        if (!runWidth(left) && !rightWidth) return view.dispatch(tr);
        const mappedClose = changes.mapPos(close, 1);
        const early = readSource(newDoc.toString(), false).find(
          ({ token, markers }) => token.type === "fence" && markers?.[0]?.[0] === open,
        )?.markers?.[1];
        if (!early || early[0] >= mappedClose) return view.dispatch(tr);

        // The parser supplies the first closer's width. The other split line
        // can require a wider fence if its marks follow the carried prefix.
        const width =
          Math.max(newDoc.sliceString(...early).trimEnd().length, rightWidth) + 1;
        const mark = markup.charAt(0);
        const closingWidth = state.sliceDoc(close, closeEnd).trimEnd().length;
        view.dispatch(
          state.update(tr, {
            changes: [
              {
                from: open + markup.length,
                insert: mark.repeat(width - markup.length),
              },
              {
                from: mappedClose + closingWidth,
                insert: mark.repeat(Math.max(0, width - closingWidth)),
              },
            ],
            sequential: true,
            annotations: isolateHistory.of("full"),
          }),
        );
      },
    };
    // A selection ending at the closing line leaves that line's own prefix in place.
    if (to === closingLine) {
      target.dispatch(
        state.update(state.replaceSelection(state.lineBreak), {
          scrollIntoView: true,
          userEvent: "input",
        }),
      );
      return true;
    }
    return (
      (containers.length > 0 && continueBlocks(target, true)) || insertNewline(target)
    );
  }

  // Return in a field that reads as a file begins a line the body shows too, carrying
  // the markers of the containers the caret's line stands in. Among a paragraph's words
  // it writes a hard break, whose backslash the preview hides, in place of any joint the
  // selection touches, keeping the spaces beside it, so Backspace on the new line takes
  // the break and gives the words back as they stood (`deletionBefore`). At a hard
  // break it begins the line after it.
  // After a paragraph's last words, where a hard break would end its block and show its
  // backslash, it begins a new paragraph, and in a list item the next item
  // (`continueBlocks`). With none of a paragraph's words before the caret, in a
  // container it continues the container as Shift+Enter does, leaving it on a bare line,
  // and elsewhere, as after a heading, it is a plain line. At the start of a heading, a
  // rule, code, a table or an HTML block, or among the markup opening it, it opens a
  // paragraph above, the caret in it, outside a list item; among a rule's or a fence
  // line's marks it acts at the line's end. Among the markers opening a paragraph's
  // line it acts at the paragraph's words. Shift+Enter does the same here, since a line
  // it continued in a container would join the paragraph above.
  // A paragraph's words are what it shows. Where the caret has them on one side only,
  // with markup between, as after a bold first word's `**`, Return acts past that
  // markup, so the markup stays with its words, and Undo puts the caret back where it
  // stood. So it does where the caret stands at the start or end of a construct's words
  // among others, as before a code span's first letter, and inside code or a picture,
  // which no break may enter, it acts at the nearer end. A heading splits after a
  // link or picture when the caret is inside it.
  function newLine(view: StateTarget): boolean {
    const { state } = view;
    if (state.readOnly) return false;
    if (state.facet(message)) return insertNewline(view);
    const { from, to } = state.selection.main;
    const { placed } = state.field(reading);
    // Return as though the caret stood at `at`.
    const actAt = (at: number): boolean =>
      newLine({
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
      });
    const parts = lineParts(state, state.doc.lineAt(from));
    const { block } = parts;
    if (splitFence(view, parts)) return true;
    // On a line holding no words after a hard break, the break ends its paragraph and a
    // new one begins, as Return after a paragraph's last words does: a hard break with
    // no words after it would show as `\`.
    const broken = hardBreakBefore(state, parts.line);
    if (from === to && broken && !state.sliceDoc(parts.markers, parts.line.to).trim()) {
      const carry = parts.containers.map(carried).join("");
      const insert = `\n${carry.trimEnd()}\n${carry}`;
      view.dispatch(
        state.update(
          {
            changes: { from: broken.from, to: parts.line.to, insert },
            selection: { anchor: broken.from + insert.length },
          },
          { scrollIntoView: true, userEvent: "input" },
        ),
      );
      return true;
    }
    if (from === to && block && block.token.type !== "paragraph_open") {
      const opens = state.doc.lineAt(block.from).number === parts.line.number;
      if (
        opens &&
        parts.markers <= from &&
        from <= parts.words &&
        !parts.containers.some(item)
      ) {
        const carry = parts.containers.map(carried).join("");
        view.dispatch(
          state.update(
            {
              changes: {
                from: parts.markers,
                insert: `\n${carry.trimEnd()}\n${carry}`,
              },
              selection: { anchor: parts.markers },
            },
            { scrollIntoView: true, userEvent: "input" },
          ),
        );
        return true;
      }
      // A setext heading's underline is the heading's end wherever the caret stands in it.
      const setext = isBlockPlacement(block, "heading_open") && !opens;
      if (parts.marks && (setext || parts.words < from) && from < parts.line.to)
        return actAt(parts.line.to);
    }
    if (
      from === to &&
      block?.token.type === "paragraph_open" &&
      parts.first &&
      from < parts.words
    )
      return actAt(parts.words);
    const paragraph = placed.find(
      ({ token, from: a, to: b }) =>
        token.type === "paragraph_open" && a <= from && to <= b,
    );
    // A paragraph's or a heading's inline source, with a task's box, which opens its
    // item's line, left to the markers, and the spaces beside its words.
    const words =
      paragraph ??
      placed.find(
        ({ token, from: a, to: b }) =>
          token.type === "heading_open" && a <= from && to <= b,
      );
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
    const holds = holding(placed, line);
    const containers = placed.filter(container).filter(holds);
    const inner = containers.at(-1);
    // On a blank line between blocks it leaves the caret on a blank line with a blank
    // line on each side, where the next words make a paragraph of their own: words on
    // a line beside a paragraph would join it.
    const blankLine = (n: number) => /^[ \t]*$/.test(state.doc.line(n).text);
    const inCode = placed.some(
      ({ token, from: a, to: b }) => isCode(token) && a <= line.from && line.from < b,
    );
    // Before a paragraph's first words it opens a paragraph above, the caret in it, as
    // after its last words it opens one below.
    if (from === to && !inner && paragraph && !before && after) {
      view.dispatch(
        state.update(
          { changes: { from, insert: "\n\n" }, selection: { anchor: from } },
          { scrollIntoView: true, userEvent: "input" },
        ),
      );
      return true;
    }
    if (from === to && !inner && !inCode && blankLine(line.number)) {
      const above = line.number > 1 && !blankLine(line.number - 1);
      const below = line.number < state.doc.lines && !blankLine(line.number + 1);
      const insert = above && below ? "\n\n" : "\n";
      const anchor = !above && below ? from : from + 1;
      view.dispatch(
        state.update(
          { changes: { from, insert }, selection: { anchor } },
          { scrollIntoView: true, userEvent: "input" },
        ),
      );
      return true;
    }
    if (inner && (!before || (!after && item(inner))) && continueBlocks(view, true))
      return true;
    // Inside a heading's words the words after the break leave it, a paragraph below it,
    // past a setext heading's underline, which stays with the words before; after them,
    // Return acts below the underline, or past a heading's closing `#`s.
    const heading =
      block && isBlockPlacement(block, "heading_open") ? block : undefined;
    const underline = heading?.markers.find(([a]) => a > line.to);
    if (heading && from === to && from >= parts.end && (underline || from < line.to))
      return actAt(underline ? state.doc.lineAt(underline[0]).to : line.to);
    const prefix = containers.map(carried).join("");
    if (heading && from === to && from > parts.words) {
      // A heading's closing `#`s stay with it.
      const close = underline ? state.doc.lineAt(underline[0]) : line;
      const end = underline ? close.from - 1 : Math.max(from, parts.end);
      const rest = state.sliceDoc(from, end);
      const restWords = rest.slice(indentation(rest));
      const opens = close.to - (end - from) + 1;
      const start = opens + prefix.length;
      const moved = state.changes([
        { from, to: end },
        { from: close.to, insert: `\n${prefix}${restWords}` },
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
      if (!changes) return true;
      view.dispatch(
        state.update(
          { changes, selection: { anchor: start } },
          { scrollIntoView: true, userEvent: "input" },
        ),
      );
      return true;
    }
    if (!before) return insertNewline(view);
    let spec;
    if (after) {
      let [a, b] = [from, to];
      // A joint shows as a space, which stays before the break.
      let space = "";
      state.field(joints).between(a, b, (jointFrom, jointTo) => {
        a = Math.min(a, jointFrom);
        b = Math.max(b, jointTo);
        space = " ";
      });
      // A hard break, with the spaces before it, is a line already: one the range starts
      // inside goes with the range, and one where it ends stays, the new line after it.
      const breaks = placed
        .filter(({ token }) => token.type === "hardbreak")
        .map(({ from: at, to: end }): [number, number] => [
          at - trailingIndentation(state.sliceDoc(state.doc.lineAt(at).from, at)),
          end,
        ]);
      a = breaks.find(([at, end]) => at < a && a < end)?.[0] ?? a;
      const hard = breaks.find(([at, end]) => at <= b && b <= end);
      // The break is the first of `BREAKS` the whole draft reads as one, and the draft
      // reads as before around it (`keeps`): words it leaves at a line's start that
      // would open a block there, as a list's marker, a `#` or a table's row does, keep
      // reading as words, their first mark escaped. Where no break does, Return changes
      // nothing.
      const rest = hard ? hard[1] : b;
      const broken = (mark: string) => {
        const insert = `${space}${mark}\n${prefix}`;
        return state.changes(
          hard
            ? [
                { from: Math.min(a, hard[0]), to: hard[0] },
                { from: hard[1], insert },
              ]
            : { from: a, to: b, insert },
        );
      };
      for (const mark of BREAKS) {
        const changes = broken(mark);
        const anchor = changes.mapPos(rest, 1);
        const made = escapedWhere(state, changes, anchor, "", (read) =>
          breaksAt(read, anchor - prefix.length - 1),
        );
        if (made) {
          spec = { changes: made.changes, selection: { anchor } };
          break;
        }
      }
      if (!spec) return true;
    } else spec = state.replaceSelection(`\n${prefix.trimEnd()}\n${prefix}`);
    view.dispatch(state.update(spec, { scrollIntoView: true, userEvent: "input" }));
    return true;
  }

  const nest =
    (deeper: boolean): ((view: EditorView) => boolean) =>
    (view) => {
      const { state } = view;
      if (state.readOnly) return false;
      const { from, to } = state.selection.main;
      const { placed } = state.field(reading);
      const changes = nestItems(state.doc.toString(), placed, from, to, deeper);
      if (!changes?.length) return Boolean(changes) && deeper;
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
    };

  return { newLine, continueBlocks, nest };
}
