/* Input settling for typed, pasted and composed text in a field's editor: keeping pasted
 * lines in their containers, parting words typed on blank lines from adjacent blocks
 * (`gapAround`), keeping fence marks as marks (`fenceBreak`), and routing words typed after
 * a hard break's backslash before the break. Words an input method composes settle once
 * it ends (`composed`).
 *
 * Rejected for fence closing: a closing fence the message's reading finds at a line's
 * end, which leaves the next words in the code and misreads an agent's code whose line
 * ends in marks; and closing only as the caret leaves the line, which shows nothing at
 * the closing backtick.
 */
import { LEAF, placedMarkdownTokens } from "../../lib/markdown.js";
import {
  blankLines,
  carriedLine,
  crowdsAbove,
  firstMark,
  isCode,
  item,
  touchesAbove,
  type FieldReading,
  type LineParts,
} from "./field-editor-reading.js";
import type {
  ChangeSet,
  ChangeSpec,
  EditorState,
  Text,
  Transaction,
} from "@codemirror/state";
import type * as CodeMirror from "/vendor/codemirror.esm.js";

/** Build the input-settling transaction filter for typed and pasted text. */
export function createFieldSettling(
  { ChangeSet, EditorState, EditorView, isolateHistory }: typeof CodeMirror,
  { message, reading, lineParts, hardBreakBefore, codeAt, escapedWhere }: FieldReading,
) {
  // Where words put at `at`, on a line of a body that held none past its markers, need a
  // line break before or after them to stand as blocks of their own: either the parser
  // would read them into a block beside them (as a paragraph's words, a heading's
  // underline or an item's lazy line), or they would touch an adjacent drawn block
  // (`data-lf-gap="0"`). On a line a hard break opens they continue its paragraph
  // instead, with where in them a backslash goes to keep them in it, as Return keeps
  // words after its break. No edits where they need none of these, or the field reads as a
  // message, whose lines stand alone.
  /** @param doc the draft with the text and its continuation prefixes inserted */
  function gapAround(
    state: EditorState,
    { line, block, containers, markers, words, bare }: LineParts,
    put: string,
    doc: Text,
    { from: at, to: end }: { from: number; to: number },
    begin: string,
  ): ChangeSpec[] {
    if (state.facet(message)) return [];
    // Words on a line a hard break opens continue its paragraph, the first mark of the
    // line's words escaped where it would open a block there, as a space after `1.`
    // would. A table's head row aside, a line opens a block by the marks, digits and
    // spaces it starts with, so only text put among them, or just after them, can make
    // it open one, and a line of words starting with no mark opens none.
    const broken = hardBreakBefore(state, line);
    if (broken) {
      const start = Math.min(words, at);
      const shown = doc.sliceString(start, doc.lineAt(start).to);
      const lead = shown.length - shown.replace(/^[ \t\d!-/:-@[-`{-~]+/, "").length;
      if (!put.includes("\n") && (at > start + lead || firstMark(shown) === null))
        return [];
      const made = escapedWhere(
        state,
        state.changes({
          from: broken.from,
          to: at,
          insert: state.sliceDoc(broken.from, at) + doc.sliceString(at, end),
        }),
        start,
        put,
        (read) =>
          read.some(
            ({ token, from: p, to: q }) =>
              token.type === "paragraph_open" && p < line.from && at < q,
          ),
      );
      if (made)
        return made.escape === null ? [] : [{ from: made.escape, insert: "\\" }];
    }
    if (state.sliceDoc(markers, line.to).trim() || !/\S/.test(put)) return [];
    const wasBlank =
      broken === undefined &&
      ((bare && !containers.some(item)) ||
        blankLines(
          state.doc,
          placedMarkdownTokens(state.doc.toString(), false),
        )(line.number));
    const placedDoc = broken ? [] : placedMarkdownTokens(doc.toString(), false);
    // On a blank line inside code they are the code's while it holds them, as indented
    // code doesn't once they stand left of its indent, and what follows them still parts
    // from them. Otherwise a block above reaching into them, as a paragraph they continue,
    // a heading whose underline they make or a table whose row they make, or an adjacent
    // drawn block they touch (`data-lf-gap="0"`), and then, with them parted from it, a
    // block from them reaching past their last line or touching the block below.
    const above =
      broken !== undefined ||
      crowdsAbove(
        placedDoc,
        doc.lineAt(at),
        at,
        wasBlank,
        Boolean(block && isCode(block.token)),
      );
    // A paste that opens a block ends the preceding paragraph. Its break's
    // backslash would become visible at that paragraph's end.
    const slash =
      broken && state.sliceDoc(broken.from, broken.from + 1) === "\\"
        ? { from: broken.from, to: broken.from + 1 }
        : null;
    const changes: ChangeSpec[] = slash ? [slash] : [];
    if (above) changes.push({ from: at, insert: begin });
    const apart = ChangeSet.of(changes, doc.length);
    const parted = apart.apply(doc);
    const past = apart.mapPos(end, 1);
    const startOfLine = apart.mapPos(line.from, -1);
    const endOfPasteLine = parted.lineAt(past).to;
    const afterBlocks = above
      ? placedMarkdownTokens(parted.toString(), false)
      : placedDoc;
    const nextLineNumber = parted.lineAt(past).number + 1;
    const nextLine =
      wasBlank && nextLineNumber <= parted.lines ? parted.line(nextLineNumber) : null;
    const below =
      afterBlocks.some(
        ({ token, from, to }) =>
          LEAF.test(token.type) &&
          startOfLine <= from &&
          from < past &&
          to > endOfPasteLine + 1,
      ) ||
      (nextLine !== null && touchesAbove(afterBlocks, nextLine.from, nextLine.to));
    if (below) changes.push({ from: end, insert: begin.replace(/[ \t]+$/, "") });
    return changes;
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
  ) {
    const { from: start, empty } = state.selection.main;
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
    const gap =
      empty && begin
        ? gapAround(
            state,
            line,
            put,
            lines.apply(doc),
            {
              from: at,
              to: lines.mapPos(at + put.length, 1),
            },
            begin,
          )
        : [];
    const from = fenceBreak(state, put, pasted);
    return lines.compose(
      ChangeSet.of(
        [...gap, ...(from === null ? [] : [{ from, insert: begin ?? "\n" }])],
        lines.newLength,
      ),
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

  // Words an input method composes go in untouched while it composes, since a line put
  // beside them would land on the line it is editing, and settle as typed words do once
  // it ends, as their own undo step. The end is the content element's `compositionend`.
  // Where CodeMirror takes the last composed words in after it, as in Firefox, the
  // settling joins that transaction, so the field never reports the unsettled words;
  // where it took them in before, as in Chromium, the settling is dispatched once the
  // event's handling is done. Under EditContext the end fires on the EditContext
  // instead, and the words stay as composed.
  const composed = (oneLine: () => boolean) => {
    let start: { state: EditorState; changes: ChangeSet } | null = null;
    let ended = false;
    const isComposed = (tr: Transaction) =>
      tr.docChanged && tr.isUserEvent("input.type.compose");
    // The settling of the composition begun at `begun`, in `doc`, the draft it left.
    const settling = ({ state, changes }: NonNullable<typeof start>, doc: Text) => {
      const { from, empty } = state.selection.main;
      let put = "";
      let only = true;
      changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        only &&= put === "" && fromA === from && toA === from;
        put = inserted.toString();
      });
      return empty && only && put ? settled(state, put, false, from, doc) : null;
    };
    const settle = (changes: ChangeSet | null) =>
      changes && !changes.empty
        ? [{ changes, sequential: true, annotations: isolateHistory.of("full") }]
        : [];
    return [
      EditorState.transactionFilter.of((tr) => {
        if (!ended || !isComposed(tr) || oneLine() || tr.startState.readOnly) return tr;
        const begun = start
          ? { ...start, changes: start.changes.compose(tr.changes) }
          : { state: tr.startState, changes: tr.changes };
        start = null;
        const changes = settle(settling(begun, tr.newDoc));
        return changes.length ? [tr, ...changes] : tr;
      }),
      EditorView.updateListener.of(({ view, transactions, changes }) => {
        if (start && !view.composing && !transactions.some(isComposed)) start = null;
        if (start) {
          start.changes = start.changes.compose(changes);
          return;
        }
        if (ended) return;
        const first = transactions.findIndex(
          (tr) => isComposed(tr) && tr.startState.selection.main.empty,
        );
        if (first < 0) return;
        const { startState } = transactions[first]!;
        start = {
          state: startState,
          changes: transactions
            .slice(first)
            .reduce(
              (all, tr) => all.compose(tr.changes),
              ChangeSet.empty(startState.doc.length),
            ),
        };
      }),
      EditorView.domEventHandlers({
        compositionend(_event, view) {
          ended = true;
          queueMicrotask(() => {
            const begun = start;
            start = null;
            ended = false;
            if (!begun || oneLine() || view.state.readOnly || view.composing) return;
            const [spec] = settle(settling(begun, view.state.doc));
            if (spec) view.dispatch(spec);
          });
          return false;
        },
      }),
    ];
  };

  return { filter, composed };
}
