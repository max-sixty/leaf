/* A field's editor: CodeMirror under the runtime's text field (text-field.js), and the
 * Markdown preview that draws the field's source the way a sent message reads.
 *
 * CodeMirror loads on request (`loadFieldEditor`; text-field.js says when). Only what
 * needs CodeMirror is built once it arrives (`fieldEditor`); the rest of this module,
 * its sibling `field-editor-*.js` modules, and the runtime they read load with the page.
 * Rejected: importing this module lazily, which gave the kernel's compiler a new entry
 * whose runtime imports regrouped its shared chunks, adding four requests to every
 * opening. text-field.js owns the field's behavior and its contract with owners; this
 * module wires CodeMirror's state (`fieldState`), reconfiguration transactions, and
 * history helpers from its sibling modules, each owning one concern (see imports below).
 * The compartments are shared by every field's state, as a compartment names a slot in a
 * state's configuration rather than holding one.
 *
 * The maintainer approved the user-visible live WYSIWYG Markdown hiding, hidden-syntax
 * editing ergonomics, and rewrite-parity behavior this editor delivers. That approval
 * covers the outcome users see rather than the implementation code itself, which stays
 * open to simpler designs that preserve the same behavior.
 */
import { leafEditorView } from "../editor-view.js";
import { createFieldReading, differing } from "./field-editor-reading.js";
import { createFieldPreview } from "./field-editor-preview.js";
import { createFieldDeletion } from "./field-editor-deletion.js";
import { createFieldBlocks } from "./field-editor-blocks.js";
import { createFieldMotion } from "./field-editor-motion.js";
import { createFieldSettling } from "./field-editor-settling.js";
import type { ChangeSpec, StateEffectType, Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type * as CodeMirror from "/vendor/codemirror.esm.js";

type OwnerStep = (host: HTMLElement) => void;
type FieldWords = {
  base: string;
  text: string;
  anchor: number;
  head: number;
  steps: readonly (readonly [OwnerStep, OwnerStep])[];
};
export type FieldConfiguration = {
  typed: (native: boolean, insert: () => void) => void;
  returned: () => boolean;
  oneLine: () => boolean;
  message: () => boolean;
  revealed: (view: EditorView, pos: number) => void;
  focused: () => void;
  readOnly: boolean;
  attributes: Record<string, string>;
};

let loaded: Promise<ReturnType<typeof fieldEditor>> | null = null;
/** The field's editor, CodeMirror loaded under it. */
export const loadFieldEditor = () =>
  (loaded ??= import("/vendor/codemirror.esm.js").then((codemirror) =>
    fieldEditor(codemirror, leafEditorView(codemirror)),
  ));

/** What a field's editor needs CodeMirror for, built from the loaded module. */
function fieldEditor(
  cm: typeof CodeMirror,
  LeafEditorView: ReturnType<typeof leafEditorView>,
) {
  const {
    EditorView,
    EditorState,
    EditorSelection,
    Prec,
    StateEffect,
    Compartment,
    keymap,
    history,
    standardKeymap,
    historyKeymap,
    isolateHistory,
    invertedEffects,
    Transaction,
  } = cm;

  // A step an owner recorded in the words' history (`record`): `run` makes it happen when
  // the history reaches it, and `back` is the step the other way.
  const ownerStep: StateEffectType<{ run: OwnerStep; back: OwnerStep }> =
    StateEffect.define();

  const readingCtx = createFieldReading(cm);
  const { message, reading } = readingCtx;
  const preview = createFieldPreview(cm, readingCtx);
  const { joints, jointBefore, livePreview } = preview;
  const { deleteAtEdge, unwrapContainers } = createFieldDeletion(
    readingCtx,
    jointBefore,
  );
  const { newLine, continueBlocks, nest } = createFieldBlocks(
    cm,
    readingCtx,
    joints,
    unwrapContainers,
  );
  const { lineSteps, rowEdge, leaveCode } = createFieldMotion(cm, readingCtx, preview);
  const settling = createFieldSettling(cm, readingCtx);

  const hooks = new Compartment();
  const editable = new Compartment();
  const histories = new Compartment();
  const attributes = new Compartment();

  const fieldExtensions = (field: FieldConfiguration) => [
    // DOM input has already changed the words when CodeMirror reads it, so its
    // bracket started at beforeinput. EditContext leaves rendering to the editor;
    // its transactions, like commands, still start before the DOM changes.
    EditorView.inputHandler.of((view, _from, _to, _text, insert) => {
      field.typed(!view.contentDOM.editContext, () => view.dispatch(insert()));
      return true;
    }),
    // Words typed over a selection replace it here, not in the DOM: in a shadow
    // root, Firefox inserts them beside a selection that crosses a decoration's
    // element and leaves the selected words in place (Firefox 157, CodeMirror
    // 6.43). The beforeinput already opened the edit's bracket. An input method's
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
          field.typed(true, () =>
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
        field.typed(true, () =>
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
    // An edit's reveal shows the caret's row in the host first; the view's own
    // reveal (annotations/editor-view.js) then carries the caret out through the page.
    EditorView.scrollHandler.of((view, range) => {
      field.revealed(view, range.head);
      return false;
    }),
    EditorView.updateListener.of((update) => {
      if (update.focusChanged) field.focused();
    }),
    // A one-line field holds one line, so a line break pasted or inserted by the
    // platform, as Android's editing does, becomes a space.
    EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged || !field.oneLine()) return tr;
      const breaks: ChangeSpec[] = [];
      tr.changes.iterChanges((_fromA, _toA, fromB, _toB, inserted) => {
        const insertedText = inserted.toString();
        for (
          let at = insertedText.indexOf("\n");
          at !== -1;
          at = insertedText.indexOf("\n", at + 1)
        )
          breaks.push({
            from: fromB + at,
            to: fromB + at + 1,
            insert: " ",
          });
      });
      return breaks.length ? [tr, { changes: breaks, sequential: true }] : tr;
    }),
    settling.filter(field.oneLine),
    keymap.of([
      // A one-line field takes no line break (`field.oneLine`).
      {
        key: "Shift-Enter",
        run: (view) => field.oneLine() || view.state.readOnly,
      },
      { key: "Enter", run: (view) => field.returned() && newLine(view) },
      {
        key: "Shift-Enter",
        run: (view) => !view.state.facet(message) && newLine(view, true),
      },
      { key: "Shift-Enter", run: (view) => continueBlocks(view) },
      // Tab in a list item nests it (`nestItems`), and stays in the field where
      // the item has nowhere to nest; Shift+Tab outdents nested items and un-bullets
      // depth-1 items or un-quotes blockquotes one level (`unwrapContainers`). On plain
      // text, Tab moves focus forward (`Save`/`Send`); Shift+Tab stops at the margin in
      // a file draft (`!message`) and moves focus back in message boxes.
      {
        key: "Tab",
        run: nest(true),
        shift: nest(false),
        stopPropagation: true,
      },
      // Outside a list or quote, a plain new line, which asks to be seen as typing
      // does, so a field at its height limit scrolls to it.
      {
        key: "Shift-Enter",
        run: (view) => (
          view.dispatch(
            view.state.update(view.state.replaceSelection("\n"), {
              scrollIntoView: true,
              userEvent: "input",
            }),
          ),
          true
        ),
      },
      // Down reaches here only where the caret has no line below (`lineStep`).
      {
        key: "ArrowDown",
        run: (view) => !field.oneLine() && leaveCode(view),
      },
      // Keys at the edge of a line's shown words, and of a row (`deleteAtEdge`,
      // `rowEdge`).
      { key: "Backspace", run: deleteAtEdge(false) },
      { key: "Delete", run: deleteAtEdge(true) },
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
    message.of(field.message()),
  ];

  /** The state a field's editor starts from: `words`, the field's draft, under the
   * field's configuration. The draft's history starts from its `base`; its `text`,
   * where the user changed it before the editor built, is one step after that, so
   * undo takes it back, followed by the `steps` an owner recorded. `anchor` and
   * `head` are its selection. `field.typed(native, insert)` runs text input the editor
   * takes, saying whether the DOM has already changed, `field.returned()` says
   * whether Return may insert a line, `field.oneLine()` whether the field holds one
   * line, `field.message()` whether its words read as a message or, where it edits a
   * Markdown body in place, as a file, which joins a paragraph's lines (`joints`),
   * `field.revealed(view, pos)` shows the row holding `pos` in the field's
   * host, and `field.focused()` hears the editor take or lose focus. */
  function fieldState(words: FieldWords, field: FieldConfiguration) {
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
        joints,
        livePreview,
        Prec.high(keymap.of(lineSteps)),
        EditorView.lineWrapping,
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
  const rebind = (field: FieldConfiguration) => ({
    effects: [
      hooks.reconfigure(fieldExtensions(field)),
      editable.reconfigure(EditorState.readOnly.of(field.readOnly)),
      attributes.reconfigure(EditorView.contentAttributes.of(field.attributes)),
    ],
    annotations: isolateHistory.of("after"),
  });
  const readOnly = (on: boolean) => ({
    effects: editable.reconfigure(EditorState.readOnly.of(on)),
  });
  const contentAttributes = (wanted: Record<string, string>) => ({
    effects: attributes.reconfigure(EditorView.contentAttributes.of(wanted)),
  });
  // A step in the history that changes no words, standing alone: taking it back calls
  // `undo`, redoing it calls `redo`, each receiving the host running the step.
  const record = (undo: OwnerStep, redo: OwnerStep) => ({
    effects: ownerStep.of({ run: redo, back: undo }),
    annotations: isolateHistory.of("full"),
  });
  // Dropping the history's field and adding it back starts it empty, in two successive
  // transactions.
  const forgetHistory = { effects: histories.reconfigure([]) };
  const startHistory = () => ({ effects: histories.reconfigure(history()) });
  // A change the history maps its steps through without taking it as a step of its
  // own, as words a refusal gives back ahead of the user's are (text-field.js, `putAhead`).
  const unrecorded = { annotations: Transaction.addToHistory.of(false) };

  /** Run the owner's steps an undo or redo reached on `host`. */
  function runOwnerSteps(transactions: readonly Transaction[], host: HTMLElement) {
    for (const tr of transactions)
      if (tr.isUserEvent("undo") || tr.isUserEvent("redo"))
        for (const effect of tr.effects)
          if (effect.is(ownerStep)) effect.value.run(host);
  }

  return {
    LeafEditorView,
    fieldState,
    rebind,
    readOnly,
    contentAttributes,
    record,
    forgetHistory,
    startHistory,
    unrecorded,
    runOwnerSteps,
  };
}
