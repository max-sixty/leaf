/* A field's editor: CodeMirror under the runtime's text field (text-field.js), and the
 * Markdown preview that draws the field's source the way a sent message reads.
 *
 * This module and its sibling `field-editor-*.js` modules need CodeMirror, so the text
 * field loads them together, on request (text-field.js says when). text-field.js owns
 * the field's behavior and its contract with owners; this module wires CodeMirror's
 * state (`fieldState`), reconfiguration transactions, and history helpers from its
 * siblings, each owning one concern. The compartments are shared by every field's
 * state, as a compartment names a slot in a state's configuration rather than holding
 * one.
 *
 * The maintainer approved the user-visible live WYSIWYG Markdown hiding, hidden-syntax
 * editing ergonomics, and rewrite-parity behavior this editor delivers. That approval
 * covers the outcome users see rather than the implementation code itself, which stays
 * open to simpler designs that preserve the same behavior.
 */
import { leafEditorView } from "../editor-view.js";
import * as codemirror from "/vendor/codemirror.esm.js";
import {
  Compartment,
  deleteCharBackwardStrict,
  EditorSelection,
  EditorState,
  EditorView,
  history,
  historyKeymap,
  invertedEffects,
  isolateHistory,
  keymap,
  Prec,
  standardKeymap,
  StateEffect,
  Transaction,
} from "/vendor/codemirror.esm.js";
import { differing } from "../../lib/text-alignment.js";
import { continueBlocks, newLine, plainLine } from "./field-editor-blocks.js";
import { leaveCode, lineSteps, rowEdge } from "./field-editor-motion.js";
import { pastes } from "./field-editor-paste.js";
import { livePreview } from "./field-editor-preview.js";
import { lineParts, reading } from "./field-editor-reading.js";
import { filter as settles } from "./field-editor-settling.js";
import type { StateEffectType } from "@codemirror/state";

type OwnerStep = (host: HTMLElement) => void;
type FieldWords = {
  base: string;
  text: string;
  anchor: number;
  head: number;
  steps: readonly (readonly [OwnerStep, OwnerStep])[];
};
export type FieldConfiguration = {
  typed: (insert: () => void) => void;
  returned: () => boolean;
  body: () => boolean;
  revealed: (view: EditorView, pos: number) => void;
  focused: () => void;
  readOnly: boolean;
  attributes: Record<string, string>;
};

export const LeafEditorView = leafEditorView(codemirror);

// A step an owner recorded in the words' history (`record`): `run` makes it happen when
// the history reaches it, and `back` is the step the other way.
const ownerStep: StateEffectType<{ run: OwnerStep; back: OwnerStep }> =
  StateEffect.define();

const hooks = new Compartment();
const editable = new Compartment();
const histories = new Compartment();
const attributes = new Compartment();

const nothingSelected = (_event: Event, view: EditorView) =>
  view.state.selection.main.empty;

// Cmd+Backspace takes a row's words and leaves the line's markers. With none before the
// caret it takes the markers, as a text box would.
const takeMarkers = (view: EditorView) => {
  const { state } = view;
  const { empty, head } = state.selection.main;
  const { line, words } = lineParts(state, state.doc.lineAt(head));
  if (!empty || state.readOnly || head === line.from || head > words) return false;
  view.dispatch({
    changes: { from: line.from, to: head },
    scrollIntoView: true,
    userEvent: "delete.line",
  });
  return true;
};

const fieldExtensions = (field: FieldConfiguration) => [
  EditorView.inputHandler.of((view, _from, _to, _text, insert) => {
    field.typed(() => view.dispatch(insert()));
    return true;
  }),
  // Words typed over a selection replace it here, not in the DOM: in a shadow
  // root, Firefox inserts them beside a selection that crosses a decoration's
  // element and leaves the selected words in place (Firefox 157, CodeMirror
  // 6.43). The field brackets the edit (`typed`). An input method's
  // composition, whose beforeinput can't be cancelled, starts once the editor
  // has taken the selected words away, since Firefox drops one begun over them
  // and keeps the words (Firefox 159); its first update is the one before the
  // editor reads it as composing. EditContext composes in the editor's model.
  EditorView.domEventHandlers({
    beforeinput(event, view) {
      const inputText = event.data;
      if (
        event.inputType === "insertCompositionText" &&
        !view.composing &&
        !view.state.selection.main.empty &&
        !view.state.readOnly &&
        !view.contentDOM.editContext
      ) {
        field.typed(() =>
          view.dispatch(
            view.state.update(view.state.replaceSelection(""), {
              userEvent: "input.type.compose.start",
            }),
          ),
        );
        return false;
      }
      if (
        event.inputType !== "insertText" ||
        inputText === null ||
        view.state.selection.main.empty ||
        view.state.readOnly ||
        view.composing
      )
        return false;
      event.preventDefault();
      field.typed(() =>
        view.dispatch(
          view.state.update(view.state.replaceSelection(inputText), {
            scrollIntoView: true,
            userEvent: "input.type",
          }),
        ),
      );
      return true;
    },
  }),
  // With nothing selected, a cut or copy takes nothing. CodeMirror's takes the line.
  EditorView.domEventHandlers({ copy: nothingSelected, cut: nothingSelected }),
  // An edit's reveal shows the caret's row in the host first; the view's own
  // reveal (annotations/editor-view.js) then carries the caret out through the page.
  EditorView.scrollHandler.of((view, range) => {
    field.revealed(view, range.head);
    return false;
  }),
  EditorView.updateListener.of((update) => {
    if (update.focusChanged) field.focused();
  }),
  settles,
  pastes,
  keymap.of([
    { key: "Shift-Enter", run: (view) => view.state.readOnly },
    // Return begins a line, and in a list the next item, where Shift+Enter begins a line
    // of the same item. Where the owner reserves Return, as a box that sends with it
    // does, Shift+Enter begins both.
    { key: "Enter", run: (view) => field.returned() && (leaveCode(view) || newLine(view)) },
    {
      key: "Shift-Enter",
      run: (view) =>
        leaveCode(view) || continueBlocks(view, field.returned() ? false : undefined),
    },
    // Tab in a list item nests it (`nestItems`), and stays in the field where
    // the item has nowhere to nest; Shift+Tab outdents nested items and un-bullets
    // depth-1 items or un-quotes blockquotes one level (`unwrapContainers`). On plain
    // text, Tab moves focus forward (`Save`/`Send`); Shift+Tab stops at the margin of
    // a body and moves focus back in message boxes.
    // Outside a list or quote, a plain new line.
    { key: "Shift-Enter", run: plainLine },
    // Elsewhere one press takes one character, a space of a line's indent included.
    {
      key: "Backspace",
      run: deleteCharBackwardStrict,
      shift: deleteCharBackwardStrict,
    },
    // Cmd+Backspace takes a row's words, and with none before the caret, what Backspace
    // takes there: its marker whole.
    { mac: "Cmd-Backspace", run: takeMarkers },
    { key: "Home", run: rowEdge("start", false), shift: rowEdge("start", true) },
    { key: "End", run: rowEdge("end", false), shift: rowEdge("end", true) },
    {
      mac: "Cmd-ArrowLeft",
      run: rowEdge("left", false),
      shift: rowEdge("left", true),
    },
    {
      mac: "Cmd-ArrowRight",
      run: rowEdge("right", false),
      shift: rowEdge("right", true),
    },
    ...standardKeymap.filter(
      ({ key }) => key !== "Escape" && key !== "Enter" && key !== "Mod-Enter",
    ),
    ...historyKeymap,
  ]),
];

/** The state a field's editor starts from: `words`, the field's draft, under the
 * field's configuration. The draft's history starts from its `base`; its `text`,
 * where the user changed it before the editor built, is one step after that, so
 * undo takes it back, followed by the `steps` an owner recorded. `anchor` and
 * `head` are its selection. `field.typed(insert)` runs text input the editor takes,
 * from the DOM or an EditContext, `field.returned()` says
 * whether Return may insert a line, `field.body()` whether it edits a Markdown body in place,
 * `field.revealed(view, pos)` shows the row holding `pos` in the field's
 * host, and `field.focused()` hears the editor take or lose focus. */
export function fieldState(words: FieldWords, field: FieldConfiguration) {
  // The run of words that differs between `base` and `text`: where the user typed.
  const { base, text } = words;
  const typed = differing(base, text);
  let state = EditorState.create({
    doc: base,
    // Taking the typing back leaves the caret where it went in.
    selection: { anchor: typed.from },
    extensions: [
      hooks.of(fieldExtensions(field)),
      // A double press selects the word its first press put the caret in, where that
      // press showed the markup the caret stands beside, as the `**` before a bold
      // first word, and so moved the word from under the pointer before the second
      // press read where it stands. Dragging on extends the selection by words, as the
      // platform's does.
      EditorView.mouseSelectionStyle.of((view, event) => {
        if (event.detail !== 2 || event.button !== 0 || event.shiftKey) return null;
        const { head } = view.state.selection.main;
        // Where nothing moved, as on a word whose markup was already shown, the press
        // selects as CodeMirror's does, a mark or a space alone included.
        const at = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
        if (at === head) return null;
        let word = view.state.wordAt(head);
        if (!word) return null;
        return {
          get(current) {
            if (!word) return view.state.selection;
            if (current === event) return EditorSelection.create([word]);
            const pos = view.posAtCoords(
              { x: current.clientX, y: current.clientY },
              false,
            );
            const other = view.state.wordAt(pos) ?? EditorSelection.cursor(pos);
            return EditorSelection.create([
              pos < word.from
                ? EditorSelection.range(word.to, other.from)
                : EditorSelection.range(word.from, Math.max(word.to, other.to)),
            ]);
          },
          update(update) {
            if (update.docChanged && word) word = word.map(update.changes);
          },
        };
      }),
      histories.of(history()),
      invertedEffects.of((tr) =>
        tr.effects
          .filter((effect) => effect.is(ownerStep))
          .map(({ value }) => ownerStep.of({ run: value.back, back: value.run })),
      ),
      reading,
      livePreview,
      Prec.high(keymap.of(lineSteps)),
      EditorView.lineWrapping,
      EditorView.perLineTextDirection.of(true),
      editable.of(EditorState.readOnly.of(field.readOnly)),
      attributes.of(EditorView.contentAttributes.of(field.attributes)),
    ],
  });
  state = state.update({
    ...(text !== base && {
      changes: typed,
      annotations: isolateHistory.of("full"),
      userEvent: "input.type",
    }),
    selection: { anchor: words.anchor, head: words.head },
  }).state;
  for (const [undo, redo] of words.steps)
    state = state.update(record(undo, redo)).state;
  return state;
}

// Another field taking up this state (text-field.js, `adopt`) ends the history's
// current step, so what the user types there next is undone apart from what they
// typed in the field that went, however soon after.
export const rebind = (field: FieldConfiguration) => ({
  effects: [
    hooks.reconfigure(fieldExtensions(field)),
    editable.reconfigure(EditorState.readOnly.of(field.readOnly)),
    attributes.reconfigure(EditorView.contentAttributes.of(field.attributes)),
  ],
  annotations: isolateHistory.of("after"),
});
export const readOnly = (on: boolean) => ({
  effects: editable.reconfigure(EditorState.readOnly.of(on)),
});
export const contentAttributes = (wanted: Record<string, string>) => ({
  effects: attributes.reconfigure(EditorView.contentAttributes.of(wanted)),
});
// A step in the history that changes no words, standing alone: taking it back calls
// `undo`, redoing it calls `redo`, each receiving the host running the step.
export const record = (undo: OwnerStep, redo: OwnerStep) => ({
  effects: ownerStep.of({ run: redo, back: undo }),
  annotations: isolateHistory.of("full"),
});
// Dropping the history's field and adding it back starts it empty, in two successive
// transactions.
export const forgetHistory = { effects: histories.reconfigure([]) };
export const startHistory = () => ({ effects: histories.reconfigure(history()) });
// A change the history maps its steps through without taking it as a step of its
// own, as words a refusal gives back ahead of the user's are (text-field.js, `putAhead`).
export const unrecorded = { annotations: Transaction.addToHistory.of(false) };

/** Run the owner's steps an undo or redo reached on `host`. */
export function runOwnerSteps(transactions: readonly Transaction[], host: HTMLElement) {
  for (const tr of transactions)
    if (tr.isUserEvent("undo") || tr.isUserEvent("redo"))
      for (const effect of tr.effects) if (effect.is(ownerStep)) effect.value.run(host);
}
