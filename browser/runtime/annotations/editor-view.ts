/* Leaf's CodeMirror adapter owns focus admission and document-local reveals.
 *
 * Runtime comment fields and package file editors share this view. Native focus never
 * reveals an enclosing frame, and editor reveal requests use Leaf's scroll owner
 * before CodeMirror can invoke its native mobile-viewport fallback. That fallback
 * also runs on desktop when a classic horizontal scrollbar reduces visualViewport.
 * The canonical navigation compartment survives retained states and is installed
 * when a caller replaces the complete state. Editor history and local scrollports
 * remain CodeMirror's. The scroll handler honors its requested alignment and
 * margins inside the editor before revealing the caret outward with nearest
 * alignment; PageUp and PageDown retain their caret position within that viewport.
 *
 * The class extends CodeMirror's view, so it is built over the CodeMirror module its
 * caller has loaded (`leafEditorView`), once per module, rather than imported with
 * this one: that keeps CodeMirror off the opening of a page that never edits, and a
 * caller that imports CodeMirror statically still gets the class synchronously.
 */
import { setScroll } from "../dom/arrivals.js";
import { canPlaceFocus } from "../dom/focus-targets.js";
import { scrollContainer } from "../dom/geometry.js";
import {
  composedRanges,
  selectEnds,
  type SelectionEnd,
} from "../dom/native-selection.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { clamp, union } from "../lib/rect.js";
import { WEBKIT } from "../shared/webkit.js";
import type {
  Compartment,
  EditorState,
  SelectionRange,
  StateEffect,
} from "@codemirror/state";
import type { Box } from "../base/box.js";
import type { Direction, EditorView, EditorViewConfig } from "@codemirror/view";

type ScrollOptions = Parameters<Parameters<typeof EditorView.scrollHandler.of>[0]>[2];

// CodeMirror exposes its scroll request and margin providers through this hook,
// but does not expose a native-free version of its default reveal. Translate that
// request only for the editor's own scrollport; Leaf owns the enclosing placement.
function travel(
  start: number,
  end: number,
  low: number,
  high: number,
  alignment: ScrollOptions["x"],
  margin: number,
  side: number,
) {
  if (alignment === "nearest") {
    if (start < low + margin) {
      const movement = start - low - margin;
      return side > 0 && end > high + movement ? end - high + margin : movement;
    }
    if (end > high - margin) {
      const movement = end - high + margin;
      return side < 0 && start - movement < low ? start - low - margin : movement;
    }
    return 0;
  }
  if (alignment === "center" && end - start <= high - low)
    return (start + end - low - high) / 2;
  return alignment === "start" || (alignment === "center" && side < 0)
    ? start - low - margin
    : end - high + margin;
}

/** What the view is built from: these exports of a CodeMirror 6 bundle, the runtime's
 * `/vendor/codemirror.esm.js` or one a package ships. */
export type CodeMirrorCore = {
  readonly Compartment: typeof Compartment;
  readonly Direction: typeof Direction;
  readonly EditorState: typeof EditorState;
  readonly EditorView: typeof EditorView;
  readonly StateEffect: typeof StateEffect;
};

interface LeafEditorViewInstance extends EditorView {
  placeSelection(): void;
}

export type LeafEditorViewClass = Omit<typeof EditorView, "prototype"> & {
  readonly prototype: LeafEditorViewInstance;
  new (config?: EditorViewConfig): LeafEditorViewInstance;
  caretAt(
    view: EditorView,
    at: number,
  ): { readonly destination: Element | Range; readonly rectangle: Box };
};

const classes: WeakMap<CodeMirrorCore, LeafEditorViewClass> = new WeakMap();
/** The view class over `codemirror`, a CodeMirror 6 bundle's namespace. */
export function leafEditorView(codemirror: CodeMirrorCore): LeafEditorViewClass {
  let made = classes.get(codemirror);
  if (!made) classes.set(codemirror, (made = editorViewOver(codemirror)));
  return made;
}

function editorViewOver({
  Compartment,
  Direction,
  EditorState,
  EditorView,
  StateEffect,
}: CodeMirrorCore) {
  // The caret at `at`, as a node a reveal can land and its rectangle, read from the DOM
  // so a scroll handler may call it while the view updates (`LeafEditorView.caretAt`).
  function caretAt(view: EditorView, at: number) {
    const position = view.domAtPos(at);
    const caret = document.createRange();
    caret.setStart(position.node, position.offset);
    caret.collapse(true);
    if (caret.getClientRects().length)
      return { destination: caret, rectangle: caret.getBoundingClientRect() };
    // Empty lines have a BR rather than a text caret rectangle. Reveal their line
    // vertically while keeping the caret at its writing edge horizontally.
    const destination =
      position.node instanceof Element ? position.node : position.node.parentElement;
    if (!destination)
      throw new Error("CodeMirror returned a caret outside its editor DOM");
    const box = destination.getBoundingClientRect();
    const x = view.textDirection === Direction.LTR ? box.left : box.right;
    return {
      destination,
      rectangle: { left: x, right: x, top: box.top, bottom: box.bottom },
    };
  }

  function placeWithinEditor(
    view: EditorView,
    selection: SelectionRange,
    options: ScrollOptions,
    head: Box,
  ) {
    const port = view.scrollDOM;
    // Only an editor box that scrolls takes a share. A text field's scrolls nothing,
    // its host scrolling instead (composing/text-field.js).
    if (!scrollContainer(port)) return;
    const rectangle = union(
      selection.empty ? [head] : [head, caretAt(view, selection.anchor).rectangle],
    );
    const margins: Record<"top" | "bottom" | "left" | "right", number> = {
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    };
    for (const provider of view.state.facet(EditorView.scrollMargins)) {
      const supplied = provider(view);
      if (supplied)
        for (const edge of EDGES)
          margins[edge] = Math.max(margins[edge], supplied[edge] ?? 0);
    }
    const box = port.getBoundingClientRect();
    const { scaleX, scaleY } = view;
    const left = box.left + port.clientLeft * scaleX;
    const top = box.top + port.clientTop * scaleY;
    const right = left + port.clientWidth * scaleX;
    const bottom = top + port.clientHeight * scaleY;
    const side = selection.head < selection.anchor ? -1 : 1;
    const horizontal =
      view.textDirection === Direction.RTL
        ? options.x === "start"
          ? "end"
          : options.x === "end"
            ? "start"
            : options.x
        : options.x;
    const xMargin = clamp(options.xMargin, -port.offsetWidth, port.offsetWidth);
    const yMargin = clamp(options.yMargin, -port.offsetHeight, port.offsetHeight);
    const x =
      horizontal === "center"
        ? (rectangle.left -
            margins.left +
            rectangle.right +
            margins.right -
            left -
            right) /
          2
        : travel(
            rectangle.left - margins.left,
            rectangle.right + margins.right,
            left,
            right,
            horizontal,
            xMargin,
            side,
          );
    const y = travel(
      rectangle.top - margins.top,
      rectangle.bottom + margins.bottom,
      top,
      bottom,
      options.y,
      yMargin,
      side,
    );
    setScroll(port, {
      left: port.scrollLeft + (port.scrollWidth > port.clientWidth ? x / scaleX : 0),
      top: port.scrollTop + (port.scrollHeight > port.clientHeight ? y / scaleY : 0),
    });
  }

  const EDGES: (keyof Box)[] = ["top", "bottom", "left", "right"];
  const navigation = new Compartment();
  const reveal = EditorView.scrollHandler.of((view, selection, options) => {
    const { destination, rectangle } = caretAt(view, selection.head);
    placeWithinEditor(view, selection, options, rectangle);
    scrollIntoView(destination, { block: "nearest" });
    return true;
  });
  const withNavigation = (state: EditorState) =>
    navigation.get(state) === undefined
      ? state.update({ effects: StateEffect.appendConfig.of(navigation.of(reveal)) })
          .state
      : state;

  return class LeafEditorView extends EditorView {
    // Set while `focus()` moves native focus, which places the caret itself once
    // focus has landed.
    #focusing = false;

    constructor(config: EditorViewConfig = {}) {
      super({
        ...config,
        state: withNavigation(config.state ?? EditorState.create(config)),
      });
      // Native Tab and shadow-root delegation bypass focus(). A hidden retained
      // editor may have lost its DOM selection while its state kept the caret.
      // Restore that caret in the arrival task, before the next key can edit at the
      // browser's collapsed position. Pointer selection follows focus and still places
      // the caret at the words the user pressed. A selection written inside the
      // focus event, before the platform finishes its focus steps, is one WebKit
      // reveals across frames as it would a retained one, so `focus()` places its
      // caret after native focus returns instead.
      this.contentDOM.addEventListener("focus", () => {
        if (!this.#focusing) this.placeSelection();
      });
      // A selection left here would go on aiming input at an editor the user has left:
      // Chromium and Firefox paste there, and WebKit edits there at every key, and reveals
      // it as focus arrives even where that prevents scrolling. So the user leaves a caret
      // just after the editor, where nothing takes input and Leaf still reads that they
      // were here (`userCaret`), and the state keeps their own caret or words for the
      // return. The caret has something after it, since from the end of an element Firefox
      // takes Tab back to the element's start. A window that loses focus leaves the editor
      // its document's active element, and moves nothing.
      this.contentDOM.addEventListener("blur", () => {
        const { root, contentDOM } = this;
        const selection = this.#selection();
        if (!selection || root.activeElement === contentDOM) return;
        const inShadow = root instanceof ShadowRoot;
        const [range] = composedRanges(selection, inShadow ? [root] : []);
        if (!range || !contentDOM.contains(range.startContainer)) return;
        const after = document.createRange();
        let left: Element = inShadow ? root.host : this.dom;
        while (!left.nextSibling && left.parentElement) left = left.parentElement;
        after.setStartAfter(left);
        const caret: SelectionEnd = [after.startContainer, after.startOffset];
        selectEnds(caret, caret);
      });
      if (!WEBKIT) return;
      // While a run of typing is open, WebKit inserts text of several lines one line at a
      // time, as a text replacement brings. The editor redraws after the first, and the
      // rest goes into nodes that have left. Writing the caret where it stands moves
      // nothing and ends the run, and then the text comes in one piece.
      this.contentDOM.addEventListener("input", (event) => {
        const selection = this.#selection();
        if (
          event instanceof InputEvent &&
          !event.isComposing &&
          selection?.type === "Caret"
        )
          selection.collapseToEnd();
      });
    }

    /** The caret at `at`: a node a reveal can land, and its rectangle. */
    static caretAt(view: EditorView, at: number) {
      return caretAt(view, at);
    }

    setState(state: EditorState) {
      super.setState(withNavigation(state));
    }

    // Places the recorded caret without scrolling (`placeSelection`).
    focus() {
      if (!canPlaceFocus()) return;
      this.#focusing = true;
      try {
        this.contentDOM.focus({ preventScroll: true });
      } finally {
        this.#focusing = false;
      }
      this.placeSelection();
    }

    // Write the recorded selection into the focused editor's DOM. A move that keeps focus
    // (`moveBefore`) still collapses the native selection, which the view would otherwise
    // read back as its own.
    placeSelection() {
      if (this.root.activeElement !== this.contentDOM) return;
      const { anchor, head } = this.state.selection.main;
      const from = this.domAtPos(anchor);
      const to = this.domAtPos(head);
      this.#selection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
    }

    // Firefox and WebKit lack ShadowRoot.getSelection; the document holds theirs.
    #selection() {
      return this.root.getSelection?.() ?? this.dom.ownerDocument.getSelection();
    }
  };
}
