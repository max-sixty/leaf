/* Compiled from field-editor-settling.ts by build/typescript.mjs; edit that file. */ /* The markers a paste into a field's editor takes: pasted lines stay in the quote or list
 * item they land in.
 */
import { ChangeSet, EditorState, isolateHistory } from "/vendor/codemirror.esm.js";
import { carriedLine, item, lineParts } from "./field-editor-reading.js";


// Pasted lines stay in the quotes and list items the caret stands in. In a list item a
// pasted line of prose that opens an item opens the next of its list, so a pasted item
// stays the item it was.
export const filter = EditorState.transactionFilter.of((tr) => {
  if (!tr.isUserEvent("input.paste")) return tr;
  // The one change that puts text in place of the selection.
  const { startState: state } = tr;
  const { from: start, to: end } = state.selection.main;
  let put = "";
  let at = start;
  tr.changes.iterChanges((from, to, fromB, _toB, inserted) => {
    if (from === start && to === end) {
      put = inserted.toString();
      at = fromB;
    }
  });
  const { block, containers, markers } = lineParts(state, state.doc.lineAt(start));
  if (start < markers || !put.includes("\n")) return tr;
  const begin = carriedLine(containers);
  const prefixes               = [];
  const code = block?.token.type === "fence" || /^ {0,3}(`{3,}|~{3,})/m.test(put);
  const sibling =
    !code && item(containers.at(-1)) ? carriedLine(containers.slice(0, -1)) : null;
  for (const { index } of put.matchAll(/\n/g)) {
    const insert =
      sibling && /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(put.slice(index + 1))
        ? sibling
        : begin;
    if (insert !== "\n")
      prefixes.push({ from: at + index, to: at + index + 1, insert });
  }
  const changes = ChangeSet.of(prefixes, tr.newDoc.length);
  return changes.empty
    ? tr
    : [tr, { changes, sequential: true, annotations: isolateHistory.of("full") }];
});
