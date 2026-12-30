/* Compiled from field-editor-blocks.ts by build/typescript.mjs; edit that file. */ /* What a new line begins with in a field's editor (`newLine`), the one place a typed key
 * writes more than itself (text-field.js). It reads the draft through the same Markdown
 * renderer that sends or paints it (`field-editor-reading.js`), so a line gets a marker
 * where the field draws one.
 *
 * Rejected: CodeMirror's Markdown continuation, whose grammar, a second beside the
 * renderer's, read the whole draft again on every key, and which takes an empty item's
 * marker.
 */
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

// A new line stays in the quotes and lists the caret's line is in, whether or not that
// line holds words: it takes their `>`, the next item's marker where the line begins an
// item, and the item's indent on its later lines and in its code. A task's next item is
// an open task. The numbers of the items after a new one stay as typed, since the message
// numbers a list from its first.
export function newLine(view             ) {
  const { state } = view;
  if (state.readOnly) return false;
  const { from } = state.selection.main;
  const line = state.doc.lineAt(from);
  const { containers, markers } = lineParts(state, line);
  const code = inFence(state, from);
  // A line left from its start, a blank one included, keeps its own markers.
  const begin =
    from === line.from || from < markers
      ? []
      : containers.map((c) =>
          item(c) && markerOn(c, line) && !code ? nextItem(c) : carried(c),
        );
  view.dispatch(
    state.update(state.replaceSelection(`\n${begin.join("")}`), {
      scrollIntoView: true,
      userEvent: "input",
    }),
  );
  return true;
}
