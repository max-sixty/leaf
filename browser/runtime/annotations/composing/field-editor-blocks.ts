/* Block and list editing commands for a field's editor: Return (`newLine`),
 * Shift+Enter container continuation (`continueBlocks`), and Tab/Shift+Tab list
 * nesting (`nestItems`, `nest`).
 *
 * Each command reads the draft through the same Markdown renderer that sends or paints
 * it (`field-editor-reading.js`), so a new line, a continued container, or a nested
 * item lands where the message will read it.
 *
 * Rejected: CodeMirror's Markdown continuation, whose grammar — a second beside the
 * renderer's — read the whole draft again on every key, ended a quote or item at a
 * fence inside it, and took three presses to leave a list.
 */
import { isBlockPlacement } from "../../lib/markdown.js";
import {
  LIST,
  carried,
  columns,
  container,
  holding,
  indentation,
  isCode,
  item,
  itemEnd,
  markerOn,
  opened,
  readLists,
  type ContainerPlacement,
  type FieldReading,
  type ItemPlacement,
  type ListItem,
  type PlacedTokens,
  type Placement,
  type StateTarget,
} from "./field-editor-reading.js";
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
  { isolateHistory, insertNewline }: typeof CodeMirror,
  { reading }: FieldReading,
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

  // Return begins a plain line, as a message shows each line it holds.
  const newLine = (view: StateTarget) => !view.state.readOnly && insertNewline(view);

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
