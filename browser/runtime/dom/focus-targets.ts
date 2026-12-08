/* DOM focus target queries, sequential tab stops, caret reading, input predicates,
   input counters, and document keyboard-focus state.

   This module owns the low-level readings of what can take focus, where native focus
   currently stands across open shadow roots (`deepFocus`, `activeIn`), whether a
   document currently owns keyboard input (`documentHoldsKeys`, `canPlaceFocus`),
   what the keyboard can step onto (`tabStops`, `holdsTabStop`), and what a control
   accepts (`readCaret`, `caretAtKey`, `typesText`, `takesLetters`,
   `controlNavigationKeys`).

   In a framed document, a sample's or any other, only the document already holding
   input may place focus: one the user has not entered would take them from the page
   around it. A top-level document always may, since placing focus in a background tab
   takes it from nobody. A trusted pointer or keyboard entry gives the frame that
   ownership before Leaf handles the gesture (bootstrap.js); arrival, the embedding
   page's navigation, remote commands and delayed work cannot borrow it from the
   parent. This is a rule for Leaf placements, not a restriction on authored browser
   scripts.

   And it exposes the document's input count and text-entry predicates, begun by
   prepaint.js before any module can load, so startup and runtime share their reading.
   Delayed work (`retainUserIntent`, user-intent.js) reads `inputCount`: has the user
   pressed, typed, scrolled, touched or left the window since the gesture that started
   it. Its question is whether that gesture is still their latest word, and any input
   is a newer one, wherever focus is; a move that only counted placements would pull
   the user back to its destination after they had gone on typing elsewhere. */
import { inputs } from "../base/inputs.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
} from "../base/state-atom.js";
import { TEXT_BOX, TAB_STOP } from "./control-selectors.js";
import {
  eachRenderedElement,
  excludedByInert,
  isElement,
  isHTML,
  renderedParent,
} from "../lib/shadow-tree.js";
import type { Caret } from "../base/held-place.js";

// The elements under `node` in the tree as rendered (`eachRenderedElement`). A host its
// author took out of the order (a negative `tabindex`) takes its whole tree out with it,
// so Tab skips what it renders.
//
// It collects into one array, as its caller wants: walked through a generator for each
// element, Tab stops over a long listing take Firefox longer than with the array. A
// walk given `until` stops at the first element it answers true for, and says whether it
// met one.
const outOfOrder = (host: Element) => {
  const tabIndex = host.getAttribute("tabindex");
  return host.shadowRoot !== null && tabIndex !== null && parseInt(tabIndex) < 0;
};
function walkRendered(
  node: Element | Document | ShadowRoot,
  until: (child: Element) => boolean,
): boolean {
  return eachRenderedElement(
    node,
    (child) => until(child) || (!outOfOrder(child) && walkRendered(child, until)),
  );
}
function renderedElements(node: Element | Document | ShadowRoot) {
  const into: Element[] = [];
  walkRendered(node, (child) => {
    into.push(child);
    return false;
  });
  return into;
}
const SEQUENTIAL = `${TAB_STOP}, iframe, audio[controls], video[controls]`;
// Whether `node` takes a Tab stop right now: one of the candidates above, or an embedded
// document or player Tab enters, in the order, enabled, drawn, and outside every inert
// box. A host that delegates its focus is no stop of its own, since Tab enters its tree.
// Which stops Tab visits, and in what order, is the browser's; nothing here predicts its
// walk.
const takesTabStop = (node: Element) =>
  node.matches(SEQUENTIAL) &&
  "tabIndex" in node &&
  typeof node.tabIndex === "number" &&
  node.tabIndex >= 0 &&
  !node.shadowRoot?.delegatesFocus &&
  !node.matches(":disabled") &&
  node.checkVisibility({ visibilityProperty: true }) &&
  !excludedByInert(node);
// The controls inside `root` that take a Tab stop right now, through open shadow trees as
// rendered.
export const tabStops = (root: Element | Document | ShadowRoot) =>
  renderedElements(root).filter(takesTabStop);
// Whether any control inside `root` takes a Tab stop right now. The control holding focus
// answers first where it is one and stands in `root` as the walk reaches it, as it does
// when a keystroke in it brings the question; otherwise the walk asks the controls only
// until one does.
export function holdsTabStop(root: Element) {
  const at = deepFocus();
  if (at && takesTabStop(at))
    for (let up = renderedParent(at); up; up = renderedParent(up)) {
      if (up === root) return true;
      if (outOfOrder(up)) break;
    }
  return walkRendered(root, takesTabStop);
}

// A destination may be an element its owner settles as the user lands on it,
// `{element, settle}`, as a chart moves its reading to the point Leaf puts the user on
// (state/visual-parts.js, `focus`). `settle` runs in `focusDestination`, as focus is
// placed on an element that can take it, and nowhere else, so a route that names a
// destination it never lands on, a hand-back that passes it by, or a placement on an
// inert or hidden element, changes nothing the owner shows. A destination is told from
// an element by its node type rather than `instanceof`, since an element of a
// same-origin frame, as a playground's preview holds, belongs to another window's
// `Element`.
export const canPlaceFocus = () => window === window.top || document.hasFocus();
export type FocusDestination = Element | { element: Element; settle: () => void };
/** The element a destination puts the user on. */
export const focusElement = (destination: FocusDestination) =>
  isElement(destination) ? destination : destination.element;

// A focus place excludes inert content, even while its closing animation paints it.
// Drawn counts `visibility: hidden` as hidden: a node under it keeps focus for a frame
// and then the browser blurs it to the body, as it does a node under `display: none`.
export const drawn = (node: Element | null | undefined) =>
  node?.isConnected &&
  !excludedByInert(node) &&
  node.checkVisibility({ visibilityProperty: true });

export const boxless = (node: Element) => getComputedStyle(node).display === "contents";
// Whether a placement can put the user on `node`, or on what it draws.
export const placeable = (node: Element | null | undefined) =>
  Boolean(drawn(node) || (node?.isConnected && boxless(node)));

// Whether focus is on `node`, or inside a shadow tree it hosts, as it does inside a
// text field's editor: the field is where the user is. A light child of it is somewhere
// else, so a container a placement lands on is landed on itself. The body is its
// document's active element whenever nothing is focused, so only `:focus` says it holds
// focus.
export const landedOn = (node: Element) =>
  node === document.body
    ? node.matches(":focus")
    : activeIn(node.getRootNode()) === node || Boolean(node.shadowRoot?.activeElement);

// Whether the user's focus is lost: on the body, or on a node no longer drawn.
export const focusLost = () => {
  const at = deepFocus();
  return !at || at === document.body || !drawn(at);
};

// What makes a control like another to a user who comes back for it, as Remove for
// Remove: its tag and its classes, as a selector.
export const likeSelector = (control: Element) =>
  control.localName +
  [...control.classList].map((name) => `.${CSS.escape(name)}`).join("");

// The input types whose selection the platform will answer for. Reading `selectionStart`
// on any other throws rather than returning null.
const CARETED = new Set(["text", "search", "url", "tel", "password"]);
export const holdsCaret = (
  node: Element,
): node is
  | HTMLInputElement
  | (HTMLElement &
      Pick<
        HTMLTextAreaElement,
        "selectionStart" | "selectionEnd" | "selectionDirection" | "setSelectionRange"
      >) =>
  isHTML(node) &&
  (node.matches(TEXT_BOX) || (isHTML(node, "input") && CARETED.has(node.type)));

// Where the user is inside an element, or null where the element holds no caret. The
// reading is a plain triple so that it can be stored and read back in another document.
export function readCaret(node: Element | null): Caret | null {
  if (!node || !holdsCaret(node)) return null;
  const { selectionStart, selectionEnd, selectionDirection } = node;
  if (selectionStart === null || selectionEnd === null || selectionDirection === null)
    return null;
  return [selectionStart, selectionEnd, selectionDirection];
}

// The element holding focus, followed down through every open shadow tree containing it
// from `at`. A closed tree answers with its host, which is the text field's case: the
// field is the box the user is in.
export const deepFocus = (
  at: Element | null = document.activeElement,
): Element | null => {
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return at;
};

export const focusRoot = (root: Node): root is Document | ShadowRoot =>
  root.nodeType === Node.DOCUMENT_NODE ||
  (root.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in root);
export const activeIn = (root: Node) => (focusRoot(root) ? root.activeElement : null);

type NativeFocusTarget = Element & Pick<HTMLElement, "focus" | "blur" | "tabIndex">;
/** Native focus methods belong to HTML, SVG and MathML elements; an arbitrary
 * namespace Element need not implement them. */
export function hasNativeFocus(element: Element): element is NativeFocusTarget {
  return (
    "focus" in element &&
    typeof element.focus === "function" &&
    "blur" in element &&
    typeof element.blur === "function" &&
    "tabIndex" in element &&
    typeof element.tabIndex === "number"
  );
}
export function nativeFocusTarget(element: Element) {
  if (!hasNativeFocus(element))
    throw new TypeError(`Element ${element.localName} has no native focus capability`);
  return element;
}
/** Blur the current native focus without moving the page's sequential focus origin. */
export function blurFocused() {
  const active = deepFocus();
  if (active) nativeFocusTarget(active).blur();
}

// Whether keyboard input currently reaches this document: the document holds focus and
// focus is not inside a child frame, which takes keystrokes of its own. Surfaces that
// advertise live keys read `documentHoldsKeys` (dom/keyboard/bindings.js,
// `advertisesKeys`), and owners that clear or repaint key hints on departure subscribe
// through `onDocumentKeyboardFocus`.
const readsKeyboardFocus = () =>
  document.hasFocus() && deepFocus()?.localName !== "iframe";
const keyboardFocus = createStateAtom(readsKeyboardFocus());
export const documentHoldsKeysAtom = keyboardFocus.atom;
const keyboardFocusReaders: Set<(focused: boolean) => unknown> = new Set();
export const onDocumentKeyboardFocus = (read: (focused: boolean) => unknown) => {
  keyboardFocusReaders.add(read);
  return () => keyboardFocusReaders.delete(read);
};
export const documentHoldsKeys = () => readsKeyboardFocus();
export function syncKeyboardFocus() {
  const next = readsKeyboardFocus();
  if (!keyboardFocus.set(next)) return;
  for (const read of keyboardFocusReaders) {
    try {
      read(next);
    } catch (error) {
      reportError(error);
    }
  }
}
window.addEventListener("focus", (event) => {
  if (event.target === event.currentTarget) syncKeyboardFocus();
});
window.addEventListener("blur", (event) => {
  if (event.target !== event.currentTarget) return;
  syncKeyboardFocus();
  // Focus moving into a child frame, or leaving where `hasFocus()` updates after `blur`
  // dispatches, settles by the next task.
  setTimeout(syncKeyboardFocus);
});
document.addEventListener("visibilitychange", syncKeyboardFocus);

// The user's inputs, counted: a key, a press, a wheel, a touch, text entered, the
// window losing focus, as find-in-page takes it, or a step Back or Forward. Delayed work
// compares the count it began at (user-intent.js), as a hand-back waiting a frame for
// its target does. A scroll is none of these: the runtime's own landings fire it, and
// each of the user's ways of scrolling begins with one that is.
export const inputCount = () => inputs.count;
// The user's inputs within the entry they are on: all of them but those that take
// them away from it, their steps Back and Forward and their leaving the window
// (base/document-inputs.js, `away`). A return to an entry's record (records/history.js) yields to
// these alone, counted from where it began, or for the document's arrival from the
// user's latest step (`enteredInputCount`).
export const entryInputCount = () => inputs.count - inputs.away;
export const enteredInputCount = () => inputs.entered;
// Mechanical owners may stop motion at the input edge, before a command or drawing
// handler consumes it. Observation adds no binding and never claims the event.
export const onUserInput: typeof inputs.observe = (read) => inputs.observe(read);

// A field's words and caret are the browser's, so a reading asks the field each time,
// and a reading through `get` follows that field's moves (`fieldCaret`), so typing in
// one field reads no other field's readings again. An edit moves the field by the
// `input` it fires. A field's closed root keeps its caret from the page's selection,
// which stands at the field's edge (native-selection.js, `userCaret`), so no
// `selectionchange` reaches the page as the caret moves inside it; leaf-text says so
// itself as its selection or value changes without an edit
// (annotations/composing/text-field.js, `fieldMoved`).
const fieldMoves = Atom.family((_field: Element) => invalidation());
// Works around Effect: `Equal.equals` walks a DOM node through all its getters.
// Each field is marked to compare as itself, since the family looks it up by `Equal`
// (base/state-atom.js, "Invalidations"). Removed by upgrading to Effect 4.2.1, whose
// `Equal` and `Hash` take a DOM node as itself (Effect-TS/effect#11445).
const movesOf = (field: Element) => fieldMoves(Equal.byReferenceUnsafe(field));
export const fieldMoved = (field: Element) => invalidate(movesOf(field));
export const fieldCaret = (get: AtomRead, field: Element) => get(movesOf(field));
document.addEventListener(
  "input",
  (event) => {
    const [field] = event.composedPath();
    if (isElement(field)) fieldMoved(field);
  },
  true,
);

// Where the caret was, as a key went down, in each box the key went down in, before
// the box's own handling moved it. A command whose meaning hangs on the caret's place,
// as ↑ from the start of a box walks out of it, reads this rather than the caret the
// field has already moved by the time the command's row is asked. It holds until the
// task after the key's, or the next key, so a row read outside a key reads the live
// caret, and a reading through `get` reads it again as each key's caret stands or lets go.
const keyCarets = createStateAtom<ReadonlyMap<Element, Caret> | null>(null);
onUserInput((event) => {
  if (event.type !== "keydown") return;
  const carets = new Map<Element, Caret>();
  for (const node of event.composedPath()) {
    const caret = isElement(node) && readCaret(node);
    if (caret) carets.set(node, caret);
  }
  const held = carets.size ? carets : null;
  keyCarets.set(held);
  if (held) setTimeout(() => keyCarets.peek() === held && keyCarets.set(null));
});
export const caretAtKey = (get: AtomRead, node: Element) =>
  get(keyCarets.atom)?.get(node) ?? null;

// Where a printed key becomes text in the box.
export const typesText = inputs.typesText;

// Where a printed key is the control's: a text box, or a select, whose letters step its
// choice.
export const takesLetters = inputs.takesLetters;

// Radio, range and select controls own their arrow navigation before a containing
// widget. Custom controls expose the same role at their focused element as the native
// input. A select steps its choice by a slider's keys, or opens its list on macOS; its
// letters are typing (`takesLetters`).
export function controlNavigationKeys(node: Element | null) {
  if (node?.matches('input[type="radio"], [role="radio"]'))
    return ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
  if (node?.matches('select, input[type="range"], [role="slider"]'))
    // A value's steps, not control-selectors.js's CARET_KEYS: the same keys today.
    return [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      "PageUp",
      "PageDown",
    ];
  return [];
}
