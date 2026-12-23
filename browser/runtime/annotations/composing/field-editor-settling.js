/* Compiled from field-editor-settling.ts by build/typescript.mjs; edit that file. */ /* Input settling for typed, pasted and composed text in a field's editor: keeping pasted
 * lines in their containers, keeping fence marks as marks (`fenceBreak`), routing
 * words typed after a hard break's backslash before the break, and taking that
 * backslash where a line begun beside it would leave it showing (`slashBeside`). Words an input method
 * composes settle once it ends (`composed`).
 *
 * Rejected for fence closing: a closing fence the message's reading finds at a line's
 * end, which leaves the next words in the code and misreads an agent's code whose line
 * ends in marks; and closing only as the caret leaves the line, which shows nothing at
 * the closing backtick.
 */
import {
  ChangeSet,
  EditorState,
  EditorView,
  isolateHistory,
  Transaction,
} from "/vendor/codemirror.esm.js";
import {
  carriedLine,
  codeAt,
  item,
  lineParts,
  reading,
} from "./field-editor-reading.js";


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

// What text `put` in place of the selection, at `at` in `doc`, the draft with it put,
// takes around it. Pasted lines stay in the quotes and list items the caret stands in,
// as a line begun with Return does. In a list item a pasted line of prose that opens an
// item opens the next of its list, so a pasted item stays the item it was. Marks put at
// a fence's line stay marks (`fenceBreak`).
function settled(
  state             ,
  put        ,
  pasted         ,
  at        ,
  doc      ,
) {
  const { from: start } = state.selection.main;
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
  const lines = ChangeSet.of(prefixes, doc.length);
  const from = fenceBreak(state, put, pasted);
  return from === null
    ? lines
    : lines.compose(ChangeSet.of({ from, insert: begin ?? "\n" }, lines.newLength));
}

// The backslash of a hard break beside the caret, where a line begun would end the
// paragraph and the backslash would show.
const slashBeside = (state             ) => {
  const { empty, head } = state.selection.main;
  const broken = state
    .field(reading)
    .placed.find(
      ({ token, from }) =>
        token.type === "hardbreak" &&
        state.sliceDoc(from, from + 1) === "\\" &&
        from < head &&
        head <= lineParts(state, state.doc.lineAt(from + 2)).words,
    );
  return empty ? broken : undefined;
};

export const filter = (oneLine               ) =>
  EditorState.transactionFilter.of((tr) => {
    // Return and Shift+Enter begin a line.
    if (tr.annotation(Transaction.userEvent) === "input") {
      const slash = slashBeside(tr.startState);
      if (!slash) return tr;
      const from = tr.changes.mapPos(slash.from, -1);
      return [tr, { changes: { from, to: from + 1 }, sequential: true }];
    }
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
    const settle = (changes           ) =>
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
    // line's end, go before it, so the backslash stays the break it shows as. Words put
    // after a break's two spaces stay after them, since a person can be typing two
    // spaces between sentences there.
    const broken = state
      .field(reading)
      .placed.find(
        ({ token, from }) =>
          token.type === "hardbreak" &&
          state.sliceDoc(from, from + 1) === "\\" &&
          from < start &&
          start === state.doc.lineAt(from).to,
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
export const composed = (oneLine               ) => {
  let start                                                    = null;
  let ended = false;
  const isComposed = (tr             ) =>
    tr.docChanged && tr.isUserEvent("input.type.compose");
  // The settling of the composition begun at `begun`, in `doc`, the draft it left.
  const settling = ({ state, changes }                           , doc      ) => {
    const { from, empty } = state.selection.main;
    let put = "";
    let only = true;
    changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      only &&= put === "" && fromA === from && toA === from;
      put = inserted.toString();
    });
    return empty && only && put ? settled(state, put, false, from, doc) : null;
  };
  const settle = (changes                  ) =>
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
      const { startState } = transactions[first] ;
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
