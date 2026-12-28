/* Block and list editing commands for a field's editor: Return (`newLine`), the quotes
 * and list items a new line continues (`continueBlocks`, for Return and Shift+Enter),
 * and the code block a blank line leaves (`leaveCode`).
 *
 * Each command reads the draft through the same Markdown renderer that sends or paints
 * it (`field-editor-reading.js`), so a new line or a continued
 * container lands where the message or body will read it.
 *
 * Rejected: CodeMirror's Markdown continuation, whose grammar — a second beside the
 * renderer's — read the whole draft again on every key, ended a quote or item at a
 * fence inside it, and took three presses to leave a list.
 */
import { insertNewline, isolateHistory } from "/vendor/codemirror.esm.js";
import {
  carried,
  carriedLine,
  codeAt,
  container,
  type ContainerPlacement,
  holding,
  item,
  lineParts,
  markerOn,
  opened,
  reading,
  type StateTarget,
} from "./field-editor-reading.js";
import type { Line } from "@codemirror/state";

// A new line in a quote or a list item begins in each container the caret's line stands
// in, as the preview reads the draft (`livePreview`), which is how the message will read
// it, a fence's code included: each quote's `>` and each item's indent. `next` says
// whether the innermost item's successor starts there, its marker in place of that
// indent; a key that has to begin both leaves it out, and the line holding the item's
// marker begins the successor. So does any key before the item's first words, since an
// item with none on its marker's line shows its marker beside the words below. Pressed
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
export function continueBlocks(view: StateTarget, next?: boolean) {
  const { state } = view;
  const { placed } = state.field(reading);
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const all = placed.filter(container);
  const holds = holding(state.doc, placed, line);
  const containers = all.filter(holds);
  const inner = containers.at(-1);
  if (!inner) return false;
  const code = placed.some((c) => c.token.type === "fence" && holds(c));
  // A line holding nothing past its markers, or past the box of a task it begins, is bare.
  const bare = (l: Line) => {
    const rest = state.sliceDoc(opened(l, all), l.to).trim();
    return (
      !rest || (`${rest} ` === CHECKBOX && all.some((c) => task(c) && markerOn(c, l)))
    );
  };
  if (from < opened(line, containers)) return false;
  const outside = containers.slice(0, -1);
  let change;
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
    const words = opened(line, containers);
    // At a task's words its box goes with them, and the item opened above is plain:
    // an empty task item shows its brackets. Words selected there go.
    const box = placed.find(
      ({ token, from: a, to: b }) =>
        token.type === "html_inline" &&
        b <= from &&
        !state.sliceDoc(words, a).trim() &&
        !state.sliceDoc(b, from).trim(),
    );
    const opens = inner.from === line.from;
    const leads = opens && (box || !state.sliceDoc(words, from).trim());
    const marker =
      item(inner) && !code && (leads || (next ?? opens))
        ? nextItem(inner)
        : carried(inner);
    const moves = box !== undefined && marker !== carried(inner);
    const insert = `\n${outside.map(carried).join("")}${moves ? marker.replace(CHECKBOX, "") : marker}`;
    change = moves ? { from: box.from, to: box.from, insert } : { from, to, insert };
    if (moves && from < to) cut = { from, to };
  }
  if (!cut && state.sliceDoc(change.from, change.to) === change.insert) return false;
  const changes = state.changes(cut ? [change, cut] : change);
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

// Return begins a line, in a list the next item. Before a heading's words the line goes
// above its `#`, so the heading moves down whole, and the caret waits on that line.
export function newLine(view: StateTarget) {
  const { state } = view;
  if (state.readOnly) return false;
  const { empty, head } = state.selection.main;
  const line = state.doc.lineAt(head);
  const { block, containers, markers, words } = lineParts(state, line);
  if (
    empty &&
    block?.token.type === "heading_open" &&
    markers <= head &&
    head <= words &&
    words < line.to
  ) {
    view.dispatch(
      state.update({
        changes: { from: markers, insert: carriedLine(containers) },
        selection: { anchor: markers },
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
    return true;
  }
  return continueBlocks(view, true) || insertNewline(view);
}

// Return on a blank last line of an open code block closes the block in place of that
// line and begins a line below it, as Return on an empty item ends a list. In a block that
// holds no code yet it begins another line.
export function leaveCode(view: StateTarget) {
  const { state } = view;
  const { main } = state.selection;
  const at = main.empty ? codeAt(state, main.head) : null;
  if (!at?.open || state.readOnly) return false;
  const { line, fence, begin, words } = at;
  if (words(line) || line.number <= state.doc.lineAt(fence.from).number + 1)
    return false;
  const insert = begin + fence.token.markup + begin;
  const from = line.from - 1;
  view.dispatch(
    state.update({
      changes: { from, to: line.to, insert },
      selection: { anchor: from + insert.length },
      scrollIntoView: true,
      userEvent: "input",
      annotations: isolateHistory.of("full"),
    }),
  );
  return true;
}
