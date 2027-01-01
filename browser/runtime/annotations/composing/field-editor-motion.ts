/* Caret motion commands over preview geometry: vertical line steps across short gap
 * lines (`lineSteps`), and row edges stopping at shown words (`rowEdge`).
 */
import { Direction, EditorSelection } from "/vendor/codemirror.esm.js";
import { closingAfter, openingBefore } from "./field-editor-preview.js";
import { lineParts, tableRow } from "./field-editor-reading.js";
import type { SelectionRange } from "@codemirror/state";
import type { BlockInfo, EditorView } from "@codemirror/view";

// `range` with its head moved where a motion put a caret, as CodeMirror's own Shift
// motions extend one. Where a line wraps, one offset ends a row and starts the next;
// the motion's `assoc` says which the caret stands at, so the caret is drawn there and
// the next motion steps from that row. The motion's goal column carries on too.
const headTo = (range: SelectionRange, moved: SelectionRange) =>
  EditorSelection.range(
    range.anchor,
    moved.head,
    moved.goalColumn,
    moved.bidiLevel ?? undefined,
    moved.assoc,
  );

// Up and Down step to the next line, however short the preview draws it. CodeMirror's
// vertical motion aims half a line of text past the caret's line, so it passes over a
// line shorter than that, as a table's delimiter row is, drawn as the rule under its
// head (field-editor-preview.js, `decorate`). Where its step
// passes over the line beside the caret's, the caret goes to that line instead, at
// the goal column CodeMirror aimed for, found in its own map of line heights.
// A display formula drawn in place of its lines is one block to CodeMirror, which enters
// it at its foot from above, so a step into one goes to the nearest of its lines.
// Without Shift, a selection collapses to its end that way, as CodeMirror's own step
// does, the caret standing where the selection's highlight ended: at a wrap, the end
// of the row above for its last end, and the start of the next for its first.
const lineStep =
  (forward: boolean, extend: boolean): ((view: EditorView) => boolean) =>
  (view) => {
    const { selection, doc } = view.state;
    const moved = EditorSelection.create(
      selection.ranges.map((range) => {
        if (!extend && !range.empty)
          return EditorSelection.cursor(
            forward ? range.to : range.from,
            forward ? -1 : 1,
          );
        let step = view.moveVertically(range, forward);
        const here = view.lineBlockAt(range.head);
        const at = forward ? here.to + 1 : here.from - 1;
        const beside = at >= 0 && at <= doc.length ? view.lineBlockAt(at) : null;
        const passed = (block: BlockInfo) =>
          step.head < block.from || step.head > block.to;
        if (beside?.widget && passed(here))
          step = EditorSelection.cursor(
            forward ? beside.from : beside.to,
            0,
            undefined,
            step.goalColumn,
          );
        else if (
          beside &&
          passed(here) &&
          passed(beside) &&
          step.goalColumn !== undefined
        ) {
          const head = view.posAtCoords(
            {
              x: view.contentDOM.getBoundingClientRect().left + step.goalColumn,
              y: view.documentTop + beside.top + beside.height / 2,
            },
            false,
          );
          step = EditorSelection.cursor(head, 0, undefined, step.goalColumn);
        }
        return extend ? headTo(range, step) : step;
      }),
      selection.mainIndex,
    );
    // A caret at the draft's start stays there on Up, and one at its end on Down.
    // CodeMirror's own binding, next, would take it past the markers that open the line.
    if (
      moved.ranges.every(
        (range, at) =>
          range.anchor === selection.ranges[at]?.anchor &&
          range.head === selection.ranges[at].head,
      )
    )
      return true;
    const select = (selection: EditorSelection) =>
      view.dispatch({ selection, scrollIntoView: true, userEvent: "select" });
    const left = doc.lineAt(selection.main.head).number;
    select(moved);
    // A table's row lays out its source as the caret comes to it, so the caret goes to
    // the character that then stands under the goal column.
    const { main } = view.state.selection;
    const line = doc.lineAt(main.head);
    if (main.goalColumn === undefined || line.number === left) return true;
    if (!tableRow(view.state, line)) return true;
    const row = view.coordsAtPos(forward ? line.from : line.to);
    if (!row) return true;
    const head = view.posAtCoords(
      {
        x: view.contentDOM.getBoundingClientRect().left + main.goalColumn,
        y: (row.top + row.bottom) / 2,
      },
      false,
    );
    const under = EditorSelection.cursor(head, 0, undefined, main.goalColumn);
    if (head !== main.head)
      select(view.state.selection.replaceRange(extend ? headTo(main, under) : under));
    return true;
  };

export const lineSteps = [
  {
    key: "ArrowUp",
    run: lineStep(false, false),
    shift: lineStep(false, true),
  },
  {
    key: "ArrowDown",
    run: lineStep(true, false),
    shift: lineStep(true, true),
  },
];

// Home and End go to the start and end of the row the caret stands on, and Cmd+Left
// and Cmd+Right to its edge on that side, which in right-to-left words is its end and
// its start. A second press leaves the caret there, as a textarea's does; CodeMirror's
// own bindings, after these, would go on to the ends of a wrapped line. On a line's
// first row, a press toward the start stops at the first word the line shows, past
// its markers and a heading's `#`, and the next press goes to the line's start, where
// they show. A press toward the end goes past hidden syntax that closes the line's last
// words, such as a link's address, so Return there leaves the link whole. It stops before
// hidden syntax that opens the next row, such as a code span's backtick, so a letter
// typed there joins the row's words rather than the code. In a table's row a press goes
// to the first cell's words or the last's, from past them too, where what is typed next
// would stand outside the table, and a press there goes on to the line's end.
export const rowEdge =
  (
    edge: "start" | "end" | "left" | "right",
    extend: boolean,
  ): ((view: EditorView) => boolean) =>
  (view) => {
    const { state } = view;
    const ltr = view.textDirectionAt(state.selection.main.head) === Direction.LTR;
    const forward =
      edge === "end" || (edge === "right" && ltr) || (edge === "left" && !ltr);
    const selection = EditorSelection.create(
      state.selection.ranges.map((range) => {
        const line = state.doc.lineAt(range.head);
        const cell = tableRow(state, line)?.markers?.at(forward ? -1 : 0);
        let moved: SelectionRange;
        if (cell) {
          // The field reads an empty line under a table as a row past the draft's end.
          const from = Math.min(cell[0], line.to);
          const words = state.sliceDoc(from, Math.min(cell[1], line.to));
          const stop =
            from +
            (!words.trim()
              ? Math.min(1, words.length)
              : forward
                ? words.trimEnd().length
                : words.length - words.trimStart().length);
          const edge = forward ? line.to : line.from;
          moved = EditorSelection.cursor(
            range.head === stop ? edge : stop,
            forward ? -1 : 1,
          );
        } else if (forward) {
          moved = view.moveToLineBoundary(range, true);
          const head = openingBefore(state, moved.head);
          if (head < moved.head) moved = EditorSelection.cursor(head, -1);
          else if (closingAfter(state, head) === line.to)
            moved = EditorSelection.cursor(line.to, -1);
        } else {
          moved = view.moveToLineBoundary(range, false);
          const { words } = lineParts(state, line);
          if (moved.head <= words)
            moved = EditorSelection.cursor(range.head > words ? words : line.from, 1);
        }
        return extend ? headTo(range, moved) : moved;
      }),
      state.selection.mainIndex,
    );
    if (!selection.eq(state.selection, true))
      view.dispatch({ selection, scrollIntoView: true, userEvent: "select" });
    return true;
  };
