/* Caret motion commands over preview geometry: vertical line steps across short gap
 * lines (`lineSteps`), row edges stopping at shown words (`rowEdge`), and ArrowDown
 * leaving a trailing code block (`leaveCode`).
 */
import { Direction, EditorSelection, isolateHistory } from "/vendor/codemirror.esm.js";
import { jointBefore, openingBefore } from "./field-editor-preview.js";
import { codeAt, lineParts, reading } from "./field-editor-reading.js";
import { isBlockPlacement } from "../../lib/markdown.js";
import type { EditorState, Line, SelectionRange } from "@codemirror/state";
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
        if (beside && passed(here) && passed(beside) && step.goalColumn !== undefined) {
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
    // A step that moves no caret leaves the press to the keys after this one, as Down
    // on the last line leaves a code block (`leaveCode`), though it would drop the goal
    // column a vertical step carries.
    if (
      moved.ranges.every(
        (range, at) =>
          range.anchor === selection.ranges[at]?.anchor &&
          range.head === selection.ranges[at].head,
      )
    )
      return false;
    view.dispatch({
      selection: moved,
      scrollIntoView: true,
      userEvent: "select",
    });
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

function cellsOn(state: EditorState, line: Line) {
  for (const c of state.field(reading).placed)
    if (isBlockPlacement(c, "tr_open") && state.doc.lineAt(c.from).number === line.number)
      return c.markers;
  return [];
}

// Home and End go to the start and end of the row the caret stands on, and Cmd+Left
// and Cmd+Right to its edge on that side, which in right-to-left words is its end and
// its start. A second press leaves the caret there, as a textarea's does; CodeMirror's
// own bindings, after these, would go on to the ends of a wrapped line. On a line's
// first row, a press toward the start stops at the first word the line shows, past
// its markers and a heading's `#`, and the next press goes to the line's start, where
// they show. A line a file's soft break joins to the one above (`joints`) shows no
// markers to stop at, and its words may start mid-row. A press toward the end stops
// before hidden syntax that opens the next row, such as a code span's backtick, so a
// letter typed there joins the row's words rather than the code. In a table's row they
// go to the first cell's words and the last's.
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
        const cell = cellsOn(state, state.doc.lineAt(range.head)).at(forward ? -1 : 0);
        if (cell) {
          const words = state.sliceDoc(...cell);
          const at = !words.trim()
            ? Math.min(1, words.length)
            : forward
              ? words.trimEnd().length
              : words.length - words.trimStart().length;
          const caret = EditorSelection.cursor(cell[0] + at, forward ? -1 : 1);
          return extend ? headTo(range, caret) : caret;
        }
        let moved = view.moveToLineBoundary(range, forward);
        if (forward) {
          const head = openingBefore(state, moved.head);
          if (head < moved.head) moved = EditorSelection.cursor(head, -1);
        } else {
          const line = state.doc.lineAt(range.head);
          const { words } = lineParts(state, line);
          if (moved.head <= words && !jointBefore(state, line))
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

// Down from the draft's last line begins a line below the code block that holds it, in
// place of the blank lines ending its code: after the closing marks an open fence
// lacks, or after a blank line that ends an indented block's code, whose indent the
// preview hides and Return carries outside a quote or list item. Nothing else reaches
// a line below code the draft ends with. Rich editors leave a code block the same way.
export function leaveCode(view: EditorView) {
  const { state } = view;
  const { main } = state.selection;
  const at = main.empty ? codeAt(state, main.head) : null;
  if (!at || state.readOnly) return false;
  const { line, fence, closing, begin, words } = at;
  let last = line;
  while (!closing && !words(last) && last.number > 1)
    last = state.doc.line(last.number - 1);
  const change = closing
    ? { from: line.to, insert: begin }
    : {
        from: last.to,
        to: line.to,
        insert: begin + fence.token.markup + begin,
      };
  view.dispatch(
    state.update({
      changes: change,
      selection: { anchor: change.from + change.insert.length },
      scrollIntoView: true,
      userEvent: "input",
      annotations: isolateHistory.of("full"),
    }),
  );
  return true;
}
