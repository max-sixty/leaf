/* Compiled from field-editor-settling.ts by build/typescript.mjs; edit that file. */ /* The line breaks and markers a field's editor adds to text put in it: pasted lines stay
 * in their containers, and a fence's marks stay marks (`fenceBreak`). A fence's closing
 * marks are the only place a typed character writes more than itself (text-field.js).
 * Words an input method composes go in as composed.
 *
 * Rejected for fence closing: a closing fence the message's reading finds at a line's
 * end, which leaves the next words in the code and misreads an agent's code whose line
 * ends in marks; and closing only as the caret leaves the line, which shows nothing at
 * the closing backtick.
 */
import { ChangeSet, EditorState, isolateHistory } from "/vendor/codemirror.esm.js";
import { carriedLine, codeAt, item, lineParts } from "./field-editor-reading.js";


// Where a line break goes so that text put at the caret leaves a fence's marks as
// marks, or null where it needs none. Words after closing marks start the line below,
// as words after a code span's closing backtick stand outside it. A paste after
// opening marks, or after a language, starts the code. A run of marks completed at the
// end of an open fence's code takes a line of its own, where it closes the fence, and
// the caret stays after it for the words that go below. The source stays a fence every
// Markdown reader takes alike, and marks meant as code stay code in a longer fence or
// a paste.
function fenceBreak(state             , put        , pasted         ) {
  const { head: caret, empty } = state.selection.main;
  const at = empty ? codeAt(state, caret) : null;
  if (!at || caret !== at.line.to) return null;
  const { fence, line, opening, closing, open, words } = at;
  const { markup } = fence.token;
  const mark = markup.charAt(0);
  if (closing) return put.startsWith(mark) ? null : caret;
  if (opening) {
    const marks = (fence.markers?.[0]?.[0] ?? line.from) + markup.length;
    const language = !/\s/.test(state.sliceDoc(marks, caret).trim());
    return pasted && language ? caret : null;
  }
  const run = caret - markup.length + 1;
  const closes = put === mark && line.text.endsWith(markup.slice(1));
  return open && !pasted && closes && words(line, run) ? run : null;
}

// What text put in place of the selection takes around it. Pasted lines stay in the
// quotes and list items the caret stands in, as a line begun with Return does. In a list
// item a pasted line of prose that opens an item opens the next of its list, so a pasted
// item stays the item it was. Marks put at a fence's line stay marks (`fenceBreak`).
export const filter = EditorState.transactionFilter.of((tr) => {
  const pasted = tr.isUserEvent("input.paste");
  if (!(pasted || tr.isUserEvent("input.type")) || tr.isUserEvent("input.type.compose"))
    return tr;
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
  if (!put) return tr;
  const { block, containers, markers } = lineParts(state, state.doc.lineAt(start));
  const begin = start < markers ? null : carriedLine(containers);
  const prefixes               = [];
  if (pasted && begin && put.includes("\n")) {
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
  }
  let changes = ChangeSet.of(prefixes, tr.newDoc.length);
  const from = fenceBreak(state, put, pasted);
  if (from !== null)
    changes = changes.compose(
      ChangeSet.of({ from, insert: begin ?? "\n" }, changes.newLength),
    );
  return changes.empty
    ? tr
    : [tr, { changes, sequential: true, annotations: isolateHistory.of("full") }];
});
