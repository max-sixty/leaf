/* Compiled from field-editor-blocks.ts by build/typescript.mjs; edit that file. */ /* The list item a new line begins in a field's editor (`newLine`), the one place a typed
 * key writes more than itself (text-field.js). It reads the draft through the same
 * Markdown renderer that sends or paints it (`field-editor-reading.js`), so a line gets a
 * marker where the field draws one.
 *
 * Rejected: CodeMirror's Markdown continuation, whose grammar, a second beside the
 * renderer's, read the whole draft again on every key, and which takes an empty item's
 * marker.
 */
import { insertNewline } from "/vendor/codemirror.esm.js";
import {
  carried,
  inFence,

  item,
  lineParts,
  markerOn,

} from "./field-editor-reading.js";

const task = ({ token }                    ) =>
  String(token.attrGet("class")).split(" ").includes("task-list-item");
const nextItem = (c                    ) =>
  `${c.token.info && Number(c.token.info) + 1}${c.token.markup} ${task(c) ? "[ ] " : ""}`;

// A new line, which begins the next item where the caret's line begins one, an empty one
// included. A task's next item is an open task. The numbers of the items after a new one
// stay as typed, since the message numbers a list from its first.
export function newLine(view             ) {
  const { state } = view;
  if (state.readOnly) return false;
  const { from } = state.selection.main;
  const line = state.doc.lineAt(from);
  const { containers, markers } = lineParts(state, line);
  const inner = containers.at(-1);
  if (!item(inner) || !markerOn(inner, line) || from < markers || inFence(state, from))
    return insertNewline(view);
  const outside = containers.slice(0, -1).map(carried).join("");
  view.dispatch(
    state.update(state.replaceSelection(`\n${outside}${nextItem(inner)}`), {
      scrollIntoView: true,
      userEvent: "input",
    }),
  );
  return true;
}
