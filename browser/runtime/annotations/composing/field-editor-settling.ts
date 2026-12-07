/* Input settling for typed and pasted text in a field's editor: keeping pasted lines in
 * their containers, keeping fence marks as marks (`fenceBreak`), and routing words typed
 * after a hard break's backslash before the break.
 *
 * Rejected for fence closing: a closing fence the message's reading finds at a line's
 * end, which leaves the next words in the code and misreads an agent's code whose line
 * ends in marks; and closing only as the caret leaves the line, which shows nothing at
 * the closing backtick.
 */
import { carriedLine, isCode, item, type FieldReading } from "./field-editor-reading.js";
import type { ChangeSet, ChangeSpec, EditorState, Text } from "@codemirror/state";
import type * as CodeMirror from "/vendor/codemirror.esm.js";

/** Build the input-settling transaction filter for typed and pasted text. */
export function createFieldSettling(
  { ChangeSet, EditorState, isolateHistory }: typeof CodeMirror,
  { reading, lineParts, codeAt }: FieldReading,
) {
  // Where a line break goes so that text put at the caret leaves a fence's marks as
  // marks, or null where it needs none. Words after closing marks start the line below,
  // as words after a code span's closing backtick stand outside it. A paste after
  // opening marks, or after a language, starts the code. A run of marks completed at the
  // end of an open fence's code takes a line of its own, where it closes the fence, and
  // the caret stays after it for the words that go below. The source stays a fence every
  // Markdown reader takes alike, and marks meant as code stay code in a longer fence or
  // a paste.
  function fenceBreak(state: EditorState, put: string, pasted: boolean) {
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

  // What text `put` in place of the selection, at `at` in `doc`, the draft with it put,
  // takes around it. Pasted lines stay in the quotes and list items the caret stands in,
  // as a line begun with Shift+Enter does: code's, which don't continue them lazily, and
  // prose's, whose second paragraph would leave them. In a list item a pasted line of
  // prose that opens an item opens the next of its list, so a pasted item stays the item
  // it was. Marks put at a fence's line stay marks (`fenceBreak`).
  function settled(
    state: EditorState,
    put: string,
    pasted: boolean,
    at: number,
    doc: Text,
  ) {
    const { from: start } = state.selection.main;
    const line = lineParts(state, state.doc.lineAt(start));
    const { block, containers, markers } = line;
    const begin = start < markers ? null : carriedLine(containers);
    const prefixes: ChangeSpec[] = [];
    if (pasted && begin && put.includes("\n")) {
      const code = (block && isCode(block.token)) || /^ {0,3}(`{3,}|~{3,})/m.test(put);
      const sibling =
        !code && item(containers.at(-1)) ? carriedLine(containers.slice(0, -1)) : null;
      // Indented code drops four columns after its containers.
      const continuation =
        block?.token.type === "code_block" && line.code && start >= line.code.words
          ? begin + "    "
          : begin;
      for (const { index } of put.matchAll(/\n/g)) {
        const insert =
          sibling &&
          /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(put.slice(index + 1))
            ? sibling
            : continuation;
        if (insert !== "\n")
          prefixes.push({ from: at + index, to: at + index + 1, insert });
      }
    }
    const lines = ChangeSet.of(prefixes, doc.length);
    const from = fenceBreak(state, put, pasted);
    return lines.compose(
      ChangeSet.of(from === null ? [] : [{ from, insert: begin ?? "\n" }], lines.newLength),
    );
  }

  const filter = (oneLine: () => boolean) =>
    EditorState.transactionFilter.of((tr) => {
      const pasted = tr.isUserEvent("input.paste");
      if (
        oneLine() ||
        !(pasted || tr.isUserEvent("input.type")) ||
        tr.isUserEvent("input.type.compose")
      )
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
      const settle = (changes: ChangeSet) =>
        !changes.empty
          ? [
              {
                changes,
                sequential: true,
                annotations: isolateHistory.of("full"),
              },
            ]
          : [];
      // Words put after a hard break's backslash, where the caret stands at its
      // line's end, go before it, so the backslash stays the break it shows as.
      const broken = state
        .field(reading)
        .placed.find(
          ({ token, from, to: brokenTo }) =>
            token.type === "hardbreak" &&
            from < start &&
            start < brokenTo &&
            start <= state.doc.lineAt(from).to,
        );
      if (broken && start === end) {
        const insert = { from: broken.from, insert: put };
        const moved = state.update({ selection: { anchor: broken.from } });
        return [
          {
            changes: insert,
            selection: { anchor: broken.from + put.length },
            scrollIntoView: true,
            userEvent: pasted ? "input.paste" : "input.type",
          },
          ...settle(
            settled(
              moved.state,
              put,
              pasted,
              broken.from,
              moved.state.update({ changes: insert }).newDoc,
            ),
          ),
        ];
      }
      const changes = settle(settled(state, put, pasted, at, tr.newDoc));
      return changes.length ? [tr, ...changes] : tr;
    });

  return { filter };
}
