/* Input settling for typed and pasted text in a field's editor: keeping pasted lines in
 * their containers, parting words typed on blank lines from adjacent blocks (`gapAround`),
 * keeping fence marks as marks (`fenceBreak`), and routing words typed after a hard
 * break's backslash before the break.
 *
 * Rejected for fence closing: a closing fence the message's reading finds at a line's
 * end, which leaves the next words in the code and misreads an agent's code whose line
 * ends in marks; and closing only as the caret leaves the line, which shows nothing at
 * the closing backtick.
 */
import { placedMarkdownTokens } from "../../lib/markdown.js";
import {
  LEAF,
  carried,
  container,
  firstMark,
  holding,
  isCode,
  item,
  opened,
  type FieldReading,
} from "./field-editor-reading.js";
import type { ChangeSpec, EditorState, Text } from "@codemirror/state";
import type * as CodeMirror from "/vendor/codemirror.esm.js";

/** Build the input-settling transaction filter for typed and pasted text. */
export function createFieldSettling(
  { EditorState, isolateHistory }: typeof CodeMirror,
  {
    message,
    reading,
    lineParts,
    hardBreakBefore,
    beginBelow,
    codeAt,
    escapedWhere,
  }: FieldReading,
) {
  // Where words put at `at`, on a line of a body that held none past its markers, need a
  // line break before or after them to stand as blocks of their own, as Return on a
  // blank line leaves them (`newLine`): the parser would otherwise read them into a
  // block beside them, above or below, as a paragraph's words, a heading's underline or
  // an item's lazy line. On a line a hard break opens they continue its paragraph
  // instead, with where in them a backslash goes to keep them in it, as Return keeps
  // words after its break. Null where they need none of these, or the field reads as a
  // message, whose lines stand alone.
  /** @param doc the words with them put */
  function gapAround(state: EditorState, at: number, put: string, doc: Text) {
    if (state.facet(message)) return null;
    const line = state.doc.lineAt(at);
    const begin = beginBelow(state, at);
    if (begin === null) return null;
    const { placed } = state.field(reading);
    const holds = state
      .sliceDoc(opened(line, placed.filter(container)), line.to)
      .trim();
    // Words on a line a hard break opens continue its paragraph, the first mark of the
    // line's words escaped where it would open a block there, as a space after `1.`
    // would. A table's head row aside, a line opens a block by the marks, digits and
    // spaces it starts with, so only text put among them, or just after them, can make
    // it open one, and a line of words starting with no mark opens none.
    if (hardBreakBefore(state, line)) {
      const { words } = lineParts(state, line);
      const start = Math.min(words, at);
      const shown = doc.sliceString(start, doc.lineAt(start).to);
      const lead = shown.length - shown.replace(/^[ \t\d!-/:-@[-`{-~]+/, "").length;
      if (!put.includes("\n") && (at > start + lead || firstMark(shown) === null))
        return { before: "", after: "", escape: null };
      const made = escapedWhere(
        state,
        state.changes({ from: at, insert: put }),
        start,
        put,
        (read) =>
          read.some(
            ({ token, from: p, to: q }) =>
              token.type === "paragraph_open" && p < line.from && at < q,
          ),
      );
      if (made) return { before: "", after: "", escape: made.escape };
    }
    if (holds || !/\S/.test(put)) return null;
    const { block } = lineParts(state, line);
    const leaves = (source: string) =>
      placedMarkdownTokens(source, false).filter(({ token }) => LEAF.test(token.type));
    const read = leaves(doc.toString());
    // On a blank line inside code they are the code's while it holds them, as indented
    // code doesn't once they stand left of its indent, and what follows them still parts
    // from them. Otherwise a block above reaching into them, as a paragraph they continue,
    // a heading whose underline they make or a table whose row they make, and then, with
    // them parted from it, a block from them reaching past their last line.
    const held =
      block !== undefined &&
      isCode(block.token) &&
      read.some((c) => isCode(c.token) && c.from <= at && at < c.to);
    const above = !held && read.some(({ from, to }) => from < line.from && to > at);
    const before = above ? begin : "";
    const source = doc.sliceString(0, at) + before + doc.sliceString(at);
    const end = at + before.length + put.length;
    const last = source.indexOf("\n", end);
    const lineEnd = last === -1 ? source.length : last;
    const below = (above ? leaves(source) : read).some(
      ({ from, to }) => line.from <= from && from < end && to > lineEnd + 1,
    );
    if (!above && !below) return null;
    return {
      before,
      after: below ? begin.replace(/[ \t]+$/, "") : "",
      escape: null,
    };
  }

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
  // it was. Words put on a line that held none stand apart (`gapAround`), and marks put
  // at a fence's line stay marks (`fenceBreak`).
  function settled(
    state: EditorState,
    put: string,
    pasted: boolean,
    at: number,
    doc: Text,
  ): ChangeSpec[] {
    const { from: start, empty } = state.selection.main;
    const begin = beginBelow(state, start);
    const code = codeAt(state, start) !== null || /^ {0,3}(`{3,}|~{3,})/m.test(put);
    const { placed } = state.field(reading);
    const holders = placed
      .filter(container)
      .filter(holding(placed, state.doc.lineAt(start)));
    const lines =
      pasted && begin && begin !== "\n"
        ? [...put.matchAll(/\n/g)].map(({ index }) => ({
            from: at + index,
            to: at + index + 1,
            insert:
              !code &&
              item(holders.at(-1)) &&
              /^[ \t]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(put.slice(index + 1))
                ? `\n${holders.slice(0, -1).map(carried).join("")}`
                : begin,
          }))
        : [];
    const gap = empty ? gapAround(state, start, put, doc) : null;
    const from = fenceBreak(state, put, pasted);
    return [
      ...(gap?.before ? [{ from: at, insert: gap.before }] : []),
      ...(gap?.escape != null ? [{ from: gap.escape, insert: "\\" }] : []),
      ...(from === null ? [] : [{ from, insert: begin ?? "\n" }]),
      ...lines,
      ...(gap?.after ? [{ from: at + put.length, insert: gap.after }] : []),
    ];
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
      const settle = (changes: ChangeSpec[]) =>
        changes.length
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
