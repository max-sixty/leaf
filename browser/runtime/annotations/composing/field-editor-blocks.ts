/* What Return writes and takes in a field's editor (`newLine`), the one place a typed key
 * does more than write itself (text-field.js). It reads the draft through the same
 * Markdown renderer that sends or paints it (`field-editor-reading.js`), so a line gets a
 * marker where the field draws one.
 *
 * Rejected: CodeMirror's Markdown continuation, whose grammar, a second beside the
 * renderer's, read the whole draft again on every key.
 */
import {
  BARE,
  carried,
  inFence,
  type ContainerPlacement,
  item,
  lineParts,
  markerOn,
  readsFile,
  type StateTarget,
} from "./field-editor-reading.js";
import type { TransactionSpec } from "@codemirror/state";

const task = ({ token }: ContainerPlacement) =>
  String(token.attrGet("class")).split(" ").includes("task-list-item");
const nextItem = (c: ContainerPlacement) =>
  `${c.token.info && Number(c.token.info) + 1}${c.token.markup} ${task(c) ? "[ ] " : ""}`;

// A new line stays in the quotes and lists the caret's line is in: it takes their `>`, the
// next item's marker where the line begins an item, and the item's indent on its later
// lines and in its code. A task's next item is an open task. The numbers of the items
// after a new one stay as typed, since the message numbers a list from its first.
//
// On a line that holds only markers, Return ends the innermost quote or list instead, as
// it does in most editors that continue one, and the line goes on in the one around it.
export function newLine(view: StateTarget) {
  const { state } = view;
  if (state.readOnly) return false;
  const { from, empty } = state.selection.main;
  const line = state.doc.lineAt(from);
  const { block, containers, markers } = lineParts(state, line);
  const code = inFence(state, from);
  const put = (change: TransactionSpec) => {
    view.dispatch(state.update(change, { scrollIntoView: true, userEvent: "input" }));
    return true;
  };
  // A line left from its start, a blank one included, keeps its own markers.
  if (from === line.from || from < markers) return put(state.replaceSelection("\n"));
  // In a Markdown file a marker alone on its line opens an item before its space is typed.
  const text = readsFile(state) ? `${line.text} ` : line.text;
  if (empty && !code && markers > line.from && BARE.test(text)) {
    const around = containers.slice(0, -1);
    const begin = around
      .map((c) => (item(c) && c === around.at(-1) ? nextItem(c) : carried(c)))
      .join("");
    // In a Markdown file a line of words right under a quote or list reads on into it, so
    // the line left empty stays, to part them.
    const insert =
      readsFile(state) && !item(around.at(-1)) ? `${begin.trimEnd()}\n${begin}` : begin;
    return put({
      changes: { from: line.from, to: line.to, insert },
      selection: { anchor: line.from + insert.length },
    });
  }
  const begin = containers
    .map((c) => (item(c) && !code && markerOn(c, line) ? nextItem(c) : carried(c)))
    .join("");
  // The four spaces that make a Markdown file's line code are its marker.
  const indent = block?.token.type === "code_block" ? "    " : "";
  return put(state.replaceSelection(`\n${begin}${indent}`));
}
