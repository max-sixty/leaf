/* Leaf's Markdown editor as a CodeMirror 6 extension (`markdownEditor`): a draft's source,
 * drawn as its Markdown reads until the caret reaches it, with the keys and pastes that
 * keep a line in its list or quote.
 *
 * The runtime's text field (field-editor.js) and the package Leaf publishes for other
 * editors (`libraries/markdown-editor/`) both run this module. So it knows nothing of a
 * Leaf page: it and the modules under it import only one another, `shared/`, `lib/` and
 * `/vendor/`, and what a page knows of a link or a picture arrives as an option
 * (`MarkdownEditorOptions`). The package's build refuses any other import
 * (`build/npm.ts`).
 */
import {
  deleteCharBackwardStrict,
  deleteToLineStart,
  EditorSelection,
  EditorView,
  keymap,
  Prec,
} from "/vendor/codemirror.esm.js";
import { newLine } from "./field-editor-blocks.js";
import { lineSteps, rowEdge } from "./field-editor-motion.js";
import { pastes } from "./field-editor-paste.js";
import { livePreview } from "./field-editor-preview.js";
import {
  lineParts,
  type MarkdownEditorOptions,
  options,
  reading,
} from "./field-editor-reading.js";
import { filter as settles } from "./field-editor-settling.js";
import type { Extension } from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";

// CodeMirror's Cmd+Backspace takes the words back to where the row's words start, so it
// leaves the line's markers. With none before the caret this takes the markers too, where
// CodeMirror's would leave part of them, as `-one`.
const takeMarkers = (view: EditorView) => {
  const { state } = view;
  const { head } = state.selection.main;
  return (
    head <= lineParts(state, state.doc.lineAt(head)).words && deleteToLineStart(view)
  );
};

/** The keys that read the draft's Markdown, except Return, which a box that sends with it
 * reserves (`newLine`). They go ahead of CodeMirror's own keymaps. */
export const markdownKeys: readonly KeyBinding[] = [
  { key: "Shift-Enter", run: newLine },
  // One press takes one character, a space of a line's indent included.
  {
    key: "Backspace",
    run: deleteCharBackwardStrict,
    shift: deleteCharBackwardStrict,
  },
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
];
export { newLine };

// A double press selects the word its first press put the caret in, where that press
// showed the markup the caret stands beside, as the `**` before a bold first word, and so
// moved the word from under the pointer before the second press read where it stands.
// Dragging on extends the selection by words, as the platform's does.
const pressedWord = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.detail !== 2 || event.button !== 0 || event.shiftKey) return null;
  const { head, assoc } = view.state.selection.main;
  // Where nothing moved, as on a word whose markup was already shown, the press
  // selects as CodeMirror's does, a mark or a space alone included.
  const point = { x: event.clientX, y: event.clientY };
  const { pos: at, assoc: side } = view.posAndSideAtCoords(point, false);
  if (at === head && side === assoc) return null;
  let word = view.state.wordAt(head);
  if (!word) return null;
  // The pointer stands on other words now, and a hand moves it a little before it lets go,
  // so it drags only once it has left those.
  const under = view.state.wordAt(at) ?? EditorSelection.cursor(at);
  return {
    get(current) {
      if (!word) return view.state.selection;
      const pos = view.posAtCoords({ x: current.clientX, y: current.clientY }, false);
      if (under.from <= pos && pos <= under.to) return EditorSelection.create([word]);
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
});

/** The editor's reading, drawing, pointer and paste behavior. Its keys come apart from it
 * (`markdownKeys`, `newLine`), since a field's owner places its own among them, and its
 * styles are `markdownStyles` (markdown-editor-styles.js). */
export const markdownEditor = (given: MarkdownEditorOptions = {}): Extension => [
  options.of(given),
  settles,
  pastes,
  pressedWord,
  reading,
  livePreview,
  Prec.high(keymap.of(lineSteps)),
  EditorView.lineWrapping,
  EditorView.perLineTextDirection.of(true),
];
