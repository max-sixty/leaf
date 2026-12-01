/* Putting the user on an element: the focus, and the caret inside it, what the
   keyboard can focus, where a closing layer hands the user back, how a change
   that moves or replaces the node they are on keeps them there, and who moved them
   each time where they are changes (`onCurrentLocation`).

   This module is the one reader of where the user is. Every other reader of it,
   or of what moved them there, reads `onCurrentLocation`, whose causes are `return`,
   `press`, `step`, `move` and `drop`. A `focusin` listener on a node hears nothing of a
   move between two nodes of one shadow tree beneath it, which reaches it as no event,
   and each reader guessing for itself which moves were the runtime's own returns or
   the keyboard's arrivals answered the same question several ways. A layer waiting
   one frame for its return target releases a hidden focused control immediately;
   a newer input owns the page and cancels that pending return. The lint
   (`architecture/current-location-listeners`) refuses `focusin` and `focusout` elsewhere, and
   `focus` and `blur` on the document or captured anywhere, except in the few files it
   names: those that ask about one element or its own subtree, and the interaction
   log, which records events and reads no current location. Rejected: keeping each reader's
   listener and having stages re-dispatch their moves to the document, which leaves
   every reader's own reading of the cause.

   It is also the one place that moves them. Every focus the runtime and the packages
   place goes through `focusDestination(node, cause)`, which says whether it is a route
   or a return; the lint (`architecture/placements`) refuses a plain `focus()` elsewhere.
   Each owner once marked its own returns with a flag its own listener read, and a plain
   `focus()` that was a return published as the user's move to every other reader.
   Rejected: keeping wrappers around a placement (`returningFocus`, `placeChrome`) that a
   caller could forget, which is how those returns reached the readers as moves.

   And it exposes the document's input count and text-entry predicates, begun by
   prepaint.js before any module can load, so startup and runtime share their reading.
   Delayed work uses the count to know whether the user moved on since it began.
   A hold asks a different question, so the two counts stay distinct:

   - A hold (`holdFocus`, `holdCurrentLocation`, `handBack`'s retry) reads `placements`: has
     focus been put anywhere since, by the user or by an owner, other than by a hold's
     own restore or a closing layer's hand-back. Its question is whether the place it
     holds is still the user's, and the user typing, pressing or scrolling in that place
     is them working there: a hold that inputs voided would drop the user from the box
     they are typing in whenever a render replaced it. A widget's hold (`holdFocus`
     with `alike: false`) also puts the user back only while their focus is lost, on
     the body or on a node no longer drawn, and tries where they last stood before the
     place it held, so a widget's hold and the one around it, which lose the same
     focus, need no order among them. Other holds keep their place across a closing
     layer's hand-back to its opener.
   - Delayed work (`retainUserIntent`, user-intent.js) reads `inputCount`: has the user
     pressed, typed, scrolled, touched or left the window since the gesture that started
     it. Its question is whether that gesture is still their latest word, and any input
     is a newer one, wherever focus is; a move that only counted placements would
     pull the user back to its destination after they had gone on typing elsewhere.

   It also keeps the one reading of the press in progress (`pressing`, `onPress`), from
   its pointerdown through the compatibility events its release owes, and the press on a
   label that leaves the user on the control they had focused until it lands
   (`focused`). Rejected: merging the two counts into one, which would void a hold on
   every keystroke; and each owner keeping its own press tracker, which is how holds
   came to read the in-between node a label press goes through, and how owners came to
   wait out a release's click each its own way, by a timer the next press could outrun
   or a flag held until the next press, and a flag a stopped release left standing.

   And it owns the primitives built on these: closing a layer and handing the user
   on as one act (`closeLayer`), and holding a place in a keyed list (`holdFocus` with
   `key`).

   The selector vocabulary lives in control-selectors.js, which imports nothing.
   In a framed document, a sample's or any other, only the document already holding
   input may place focus: one the user has not entered would take them from the page
   around it. A top-level document always may, since placing focus in a background tab
   takes it from nobody. A trusted pointer or keyboard entry gives the frame that
   ownership before Leaf handles the gesture (bootstrap.js); arrival, the embedding
   page's navigation, remote commands and delayed work cannot borrow it from the
   parent. This is a rule for Leaf placements, not a restriction on authored browser
   scripts.

   Its dependencies are structural vocabulary, rendering and writes; importing a
   gesture owner would cycle through its focus dependency. */
import { afterScript } from "../base/rendering.js";
import { nextRender } from "../lib/frame-pass.js";
import { inputs } from "../base/inputs.js";
import { signal } from "/vendor/signals-core.js";
import { keeps } from "../lib/keeps.js";
import { MODIFIER_KEYS, TEXT_BOX, TAB_STOP } from "./control-selectors.js";
import { eventSource, pressIsKeyboardActivation } from "../base/pointer.js";
import {
  eachRenderedElement,
  excludedByInert,
  hostIn,
  isElement,
  isHTML,
  isNativeLayer,
  renderedParent,
  renderedUnder,
  shadowHost,
} from "../lib/shadow-tree.js";
import type { Caret } from "../base/held-place.js";

export type PlacementCause = "move" | "step" | "return" | "press";
export type CurrentLocationCause = PlacementCause | "drop";
type LocationReader = (
  node: Element | null,
  cause: CurrentLocationCause,
  left: Element | null,
) => unknown;
type LabelPress = { held: Element; pointerId: number; label: HTMLLabelElement };
type PressedPath = WeakRef<EventTarget>[];
type StandInDestination = Element | boolean | null | void;
type StandInResult = StandInDestination | PromiseLike<StandInDestination>;
type StandIn = StandInResult | (() => StandInResult);
type FocusRestore = (...standIns: StandIn[]) => boolean | PromiseLike<boolean>;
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

// Put the user on an element, saying what moved them there. Every focus the runtime and
// the packages place goes through here (the lint `architecture/placements` refuses a
// plain `focus()` elsewhere), because the call is the only place that knows whether it
// is the user going somewhere or the runtime handing them back, and every reader of
// where they are (`onCurrentLocation`) needs that word: a return that published as a move
// released held news, opened a cluster's options and chose a card the user never went
// to. The cause is one of:
//
// - `move`: a route taking the user somewhere, whether a key or a press began it;
// - `step`: standing in for Tab or Shift+Tab;
// - `return`: putting the user back where they came from or handing them across, a
//   closing layer's hand-back, a re-render carrying them to the node that replaced the
//   one they were on, a chrome placement moving the box they are in;
// - `press`: landing on a control to press it on the user's behalf, as a go-to that
//   presses a control does: the readers take it as the platform's focus for a press,
//   which asks for what it lands on and opens nothing on arrival.
//
// A focus that runs inside another placement, as a component's own focus handler
// forwarding to its selected child does, is part of that placement and takes its cause.
// A reader of where the user is that moves them answers a reading, not the
// placement that caused it, so its own placement names its own cause.
//
// The element may not be a tab stop: where it will not take focus, lend it the tab stop
// a control has for exactly as long as it holds it —
// the lend leaves when focus leaves it within the document, so a paragraph the Go-to
// sequence landed on is a paragraph again once the user moves off it, and `tabindex`
// never becomes a thing the runtime leaves behind on an author's element. An element
// that already declares a stop keeps its own. What wants this is an arrival at an
// element nobody owns — a go-to hint completing on a fold, a heading or a link's
// fragment; the reference handing a user back to the block they were reading; the skip
// link landing on the floating panel when none of its controls will take them. Each is "the
// user is now here", and each needs the browser's sequential focus navigation starting
// point to move with them, which is what `focus()` does and what nothing else does.
//
// A caret is where the user is inside the element they are on, so it arrives with them.
// An arrival that is a return — a bar moved between two parents, a seat re-rendered, a
// thread reconciled, a replaced document handing back the place the user was in —
// reads the caret with `readCaret` before its element goes away and passes it here, so
// that the focus and the place inside it land in one act rather than in two. Passing no
// caret leaves the platform's, which is what a first arrival wants.
//
// Placements never ask the browser to reveal their target: native focus scrolling
// crosses browsing contexts. A caller needing reveal uses document-local scrolling.
//
// A destination may be an element its owner settles as the user lands on it,
// `{element, settle}`, as a chart moves its reading to the point Leaf puts the user on
// (state/visual-parts.js, `focus`). `settle` runs here, as focus is placed on an element that
// can take it, and nowhere else, so a route that names a destination it never lands
// on, a hand-back that passes it by, or a placement on an inert or hidden element,
// changes nothing the owner shows. A destination is told from an element by its node
// type rather than `instanceof`, since an element of a same-origin frame, as a
// playground's preview holds, belongs to another window's `Element`.
export const canPlaceFocus = () => window === window.top || document.hasFocus();
const CAUSES = new Set(["move", "step", "return", "press"]);
export type FocusDestination = Element | { element: Element; settle: () => void };
/** The element a destination puts the user on. */
export const focusElement = (destination: FocusDestination) =>
  isElement(destination) ? destination : destination.element;
/** @returns where focus landed */
export function focusDestination(
  destination: FocusDestination,
  cause: "move" | "step" | "return" | "press",
  {
    caret = null,
    itself = false,
    ...unknown
  }: { caret?: Caret | null; itself?: boolean } = {},
): Element | null {
  if (!CAUSES.has(cause)) throw new TypeError(`focusDestination: no cause ${cause}`);
  const unexpected = Object.keys(unknown);
  if (unexpected.length)
    throw new TypeError(`focusDestination: unknown options ${unexpected.join(", ")}`);
  if (!canPlaceFocus()) return null;
  const element = focusElement(destination);
  const landed = placed(cause, () => {
    if (!isElement(destination) && drawn(element)) destination.settle();
    return placeOn(element, itself);
  });
  if (caret && holdsCaret(element)) element.setSelectionRange(...caret);
  return landed;
}
// Focus on `node`, with a stop lent where it is no control of its own. An element laid
// out `display: contents` draws no box, and no engine focuses one unless it hands focus
// on, as a host delegating its focus does, so the user stands on the first thing it
// draws that takes them: where its content starts, past anything hidden or disabled.
// With `itself`, the placement goes no further than `node`, for a caller that tries
// another place where `node` takes no focus.
//
// Whether the node shows its focus follows the input that led here. Left to guess,
// the platform carries over the visibility of the focus being left, so a keyboard
// route after a press would land unseen in Firefox, as a composer return does, and a
// press after a key would land ringed, as on the first reaction of a list a click
// opens. A field that takes typing shows its focus however the user arrived, as the
// platform's own rule has it. A press-led placement asks for unseen focus only where
// the focus being left shows its ring: an explicit `focusVisible: false` holds through
// later keys in both engines, so asking for it where the platform's guess is already
// unseen would keep a key the user presses next from ringing the node, as Chromium's
// own rule rings it.
function placeOn(node: Element, itself = false): Element | null {
  const visible =
    !pressLed() || typesText(node)
      ? true
      : deepFocus()?.matches(":focus-visible")
        ? false
        : undefined;
  const options = {
    preventScroll: true,
    ...(visible !== undefined && { focusVisible: visible }),
  };
  nativeFocusTarget(node).focus(options);
  if (!landedOn(node) && lendable(node)) lendStop(node, options);
  if (landedOn(node)) return node;
  let landed: Element | null = null;
  if (boxless(node) && !itself)
    eachRenderedElement(node, (child) => {
      if (!landed && placeable(child) && hasNativeFocus(child)) landed = placeOn(child);
    });
  return landed;
}
const boxless = (node: Element) => getComputedStyle(node).display === "contents";
// Whether a placement can put the user on `node`, or on what it draws.
const placeable = (node: Element | null | undefined) =>
  Boolean(drawn(node) || (node?.isConnected && boxless(node)));
// The cause of the placement running now, null outside one. The outermost placement
// names it, since whatever focus runs inside it is part of the same act.
let placing: PlacementCause | null = null;
const placed = <T>(cause: PlacementCause, move: () => T): T => {
  const was = placing;
  placing ??= cause;
  try {
    return move();
  } finally {
    placing = was;
  }
};

// Whether focus is on `node`, or inside a shadow tree it hosts, as it does inside a
// text field's editor: the field is where the user is. A light child of it is somewhere
// else, so a container a placement lands on is landed on itself. The body is its
// document's active element whenever nothing is focused, so only `:focus` says it holds
// focus.
const landedOn = (node: Element) =>
  node === document.body
    ? node.matches(":focus")
    : activeIn(node.getRootNode()) === node || Boolean(node.shadowRoot?.activeElement);

// A stop is lent only to a drawn element that is no control of its own: a control that
// would not take focus is disabled, inert or hidden, and a stop would not change that.
const lendable = (node: Element) => drawn(node) && !node.matches(TAB_STOP);

// The elements wearing a stop lent here, which is no part of what their author wrote.
const lent = new WeakSet<Element>();
export const wearsLentStop = (element: Element) => lent.has(element);

// Run `leave` once, when the user moves off `element` within the document. A window
// losing system focus blurs the element too, but leaves it the document's focused
// area, and the platform hands focus back to it when the window returns; any other app
// taking key focus for a moment does it, such as macOS's dialog verifying a newly
// installed binary. That blur is not the user moving off, and what is held for as long
// as they are on the element is held through it. During every other blur, the element
// is no longer its root's activeElement: `el.blur()`, and focus moving to another
// element in light or shadow DOM, in Chromium, Firefox and WebKit.
function whenLeft(element: Element, leave: () => unknown) {
  const blur = () => {
    if (activeIn(element.getRootNode()) === element) return;
    element.removeEventListener("blur", blur);
    leave();
  };
  element.addEventListener("blur", blur);
}

function lendStop(destination: Element, options: FocusOptions) {
  if (destination.hasAttribute("tabindex")) return;
  // Only the `-1` lent here is taken back: a box that came to scroll meanwhile wears
  // the reach pass's stop (reach.js), which is that pass's to take. Taking it back
  // while the element is still focused makes it unfocusable under the user, and the
  // browser drops them to the body.
  const giveBack = () => {
    lent.delete(destination);
    if (destination.getAttribute("tabindex") === "-1")
      destination.removeAttribute("tabindex");
  };
  lent.add(destination);
  destination.setAttribute("tabindex", "-1");
  nativeFocusTarget(destination).focus(options);
  if (!landedOn(destination)) {
    giveBack();
    return;
  }
  whenLeft(destination, giveBack);
}

// The input types whose selection the platform will answer for. Reading `selectionStart`
// on any other throws rather than returning null.
const CARETED = new Set(["text", "search", "url", "tel", "password"]);
const holdsCaret = (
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

const focusRoot = (root: Node): root is Document | ShadowRoot =>
  root.nodeType === Node.DOCUMENT_NODE ||
  (root.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in root);
const activeIn = (root: Node) => (focusRoot(root) ? root.activeElement : null);

type NativeFocusTarget = Element & Pick<HTMLElement, "focus" | "blur" | "tabIndex">;
/** Native focus methods belong to HTML, SVG and MathML elements; an arbitrary
 * namespace Element need not implement them. */
function hasNativeFocus(element: Element): element is NativeFocusTarget {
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

// A press on a label can blur the element the user was on to the body, or let a
// containing thread take focus, before the platform focuses the label's control at its
// click. Those in-between nodes are no new current location: until the press lands, the user
// remains on the previously focused element, for every reader of where they are, every hold
// and every key. The press leaves DOM focus alone and keeps the platform's default, so a
// drag still selects a label's words. The current location's focus paint stays on that held
// element and its composed ancestry until the press lands.
//
// It lands at the label's click, whose default focuses the control, which a tap delivers
// after its release, or at a release off the label, which no click on it follows, or at
// a native menu, which swallows the release. A cancel, the window losing focus, a key
// (which puts the user back on the held element) and a runtime placement each end it
// too. A second contact meanwhile is no part of it. Focus that reaches the label's
// control lands it there, as the platform does at once for a press on a range a
// label holds and at the click for one on a checkbox (where it focuses one at all).
let labelPress: LabelPress | null = null;
const heldByLabel = () => (labelPress?.held.isConnected ? labelPress.held : null);
function finishLabelPress() {
  const press = labelPress;
  if (!press) return null;
  labelPress = null;
  return press;
}
// Current location is read once more a task after the press lands, when the control's focus at
// the click has been read: a press that left the user on a node no reading told, or
// nowhere, as a label whose control takes no focus does, is the user's own move.
function landLabelPress() {
  if (!finishLabelPress()) return;
  setTimeout(() => {
    if (labelPress) return;
    const at = deepFocus();
    if (at && at !== document.body) return reconcile(null, pressedPath);
    if (!drawn(published?.deref())) return;
    placements += 1;
    lastLocation = null;
    publish(null, cause(null));
  });
}

// Where the user is: the element holding focus, inside any open shadow tree, the
// element a press on a label holds them on, or where a press on what a tab panel holds
// will land (`standingFor`). Asked in `tree`, a document or shadow root,
// it is the node standing for that place there, as `tree.activeElement` retargets focus:
// the host of the shadow tree the user is in, for a reader comparing or containing
// nodes of that tree. Every reading of focus elsewhere in the runtime asks here, so none
// misses a label press or a shadow tree (eslint's `architecture/current-location-reads`);
// a package asks the browser.
// Mechanical focus queries made while rendering stay untracked, so restoring focus
// cannot subscribe a render to itself. Keyboard reflection follows where the user is
// through this revision, either explicitly or by reading inside `followingFocus`, where
// asking `focused` subscribes the reading: a move then reads again only what asked.
const currentLocation = signal(0);
export const focusRevision = () => currentLocation.value;
let following = 0;
export function followingFocus<T>(read: () => T): T {
  following += 1;
  try {
    return read();
  } finally {
    following -= 1;
  }
}
export const focused = (tree: Node | null = null) => {
  if (following) focusRevision();
  const at = heldByLabel() ?? standingFor(deepFocus());
  return tree ? hostIn(at, tree) : at;
};

// Whether keyboard input currently reaches this document: the document holds focus and
// focus is not inside a child frame, which takes keystrokes of its own. Surfaces that
// advertise live keys read `documentHoldsKeys` (dom/keyboard/bindings.js,
// `advertisesKeys`), and owners that clear or repaint key hints on departure subscribe
// through `onDocumentKeyboardFocus`.
const readsKeyboardFocus = () =>
  document.hasFocus() && deepFocus()?.localName !== "iframe";
const keyboardFocus = signal(readsKeyboardFocus());
const keyboardFocusReaders: Set<(focused: boolean) => unknown> = new Set();
export const onDocumentKeyboardFocus = (read: (focused: boolean) => unknown) => {
  keyboardFocusReaders.add(read);
  return () => keyboardFocusReaders.delete(read);
};
export const documentHoldsKeys = () => {
  void keyboardFocus.value;
  return readsKeyboardFocus();
};
function syncKeyboardFocus() {
  const next = readsKeyboardFocus();
  if (next === keyboardFocus.peek()) return;
  keyboardFocus.value = next;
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

// Holding the user's place across a change to the tree they are in. Moving a node
// blurs whatever it holds to the body in the same call, and hiding one does the same a
// frame later, on no frame an owner can count; the node keeps its value and selection,
// but the user's current location on it is gone. Focus lives as long as its node, so whatever
// moves, hides or replaces nodes under the user hands their place across itself:
// `holdFocus(scope)` reads where the user is inside `scope` before the change, with
// the caret there, and the function it returns puts them back.
//
// The held node comes first. Where the change removed or hid it, the caller names its
// stand-ins, most particular first: the replacement keyed on the identity the held node
// had, then the widget's own fallback. The user lands on the first that is drawn and
// takes focus, and the caret goes with them, since a stand-in is the same place under a
// new node. A stand-in may be a function, called only if the ones before it fail, since
// finding it may itself put something up, such as the card a thread moved to. Returning
// an element makes it the same place under a new node, and the caret goes there too. A
// stand-in that is somewhere else, such as the reply of the thread a seat's box gave way
// to, is the caller's own landing: it puts the user there its own way, takes no caret,
// and returns `true` where it did. Restoring answers whether the user is now on one
// of them.
// An asynchronous stand-in returns its actual landed element. Only that still-focused
// destination can receive the held caret; its owner retains permission across the wait.
//
// Nothing is owed while the user is still on the held node and it is drawn, and
// nothing once focus has been placed anywhere since the hold began: a user who moved on
// during a wait, or an owner inside the change that landed them itself, said the newer
// word, as with `handBack`. A restore putting the user back in the place it held is not
// a newer word, so holds nest; a function stand-in is the owner's own act, and wherever
// it moves focus is a placement to every other hold.
//
// A change can also run before the owner that hands the user on: a widget rebuilding
// its tree drops the box a later pass draws again elsewhere, and focus is on the body
// before any hold is read. So a hold read while the user has no current location holds the node
// that change dropped them from, while it is not drawn and they have neither been placed
// nor acted since.
//
// `null` where the user is not, and was not dropped from, inside `scope`, which
// may be a shadow root or a node already taken out of the document. The platform's
// retargeting answers that: a user inside a widget's shadow tree is inside the scope
// holding the widget.
//
// A hold is a reading and nothing more, so one its caller never restores, such as a
// batch's that commits, costs nothing: the one listener below counts placements for
// every hold, and a hold compares the count it began at.
//
// Which placements are a newer word: every one but a hold's own restore and a closing
// layer's own hand-back. A hold putting the user back in the place it held is not, so
// holds nest. A layer handing focus back to its opener as it closes, as an auto popover
// does when a re-render takes its strip away, is the layer's and not the user going
// anywhere, so the hold still waiting on that re-render keeps its place. A closer that
// names where the user goes (`handBack`, or any `return` placed here) has decided, and a
// hold waiting gives way to it.
let restoring = false;
let placements = 0;
// The user’s last location. A change that removes or hides the node they are on puts
// focus on the body and fires no `focusin`, so this still names that node afterwards.
// A move between two nodes of one shadow tree reaches the document as neither event, so
// each entered root reads its own `focusin` (`watchCurrentLocationIn`), and the node focus leaves for
// nowhere is read off the path of the `focusout` that says so. Every later placement
// writes it again, so it names a place nothing has placed the user away from.
//
// The user acting while they have no current location, a key, a press, a wheel, a touch, is them
// going on from there, so the dropped place is forgotten: a later owner putting them
// back in it would take them from whatever they went on to. While they still have a current location, the same inputs are them working there, and change nothing.
// A removed place remains available to its replacement, but owns no node lifetime.
let lastLocation: WeakRef<Element> | null = null;
// Every change to where the user is goes to each reader `onCurrentLocation` names, as
// `read(node, cause, left)`: the node they are now on, null where they are nowhere;
// what moved them there; and the node the readers last heard they were on, null where
// that was nowhere or the removed node has been collected. The causes:
//
// - `return`: the runtime putting them back or handing them across: a placement that
//   says so (`focusDestination`), a hold restoring its place (`holdFocus`,
//   `holdCurrentLocation`), a closer handing them back (`handBack`), or the platform handing
//   focus back from a layer it closed, as a dialog closed with Escape does;
// - `press`: focus landing on the node the user's last press was on, or on a control
//   holding it, before a key follows: the platform's own focus for the press, which asks
//   for what it lands on; or a placement landing on a control to press it on the user's
//   behalf (`focusDestination`), which asks the same;
// - `step`: sequential navigation, Tab or Shift+Tab, whether the browser moves them or
//   a placement stands in for it;
// - `move`: a placement taking them somewhere, or anything else, whether a key or a
//   press began it (`pressLed` says which);
// - `drop`: a change hid or removed the node they had focused, and focus fell to the body,
//   read as `null`. The dropped place is still where they are for every hold, and the
//   one to put them back is the owner of the change, so a reader of where they are
//   lets it pass; what it tells is that the node holding focus is gone from the screen,
//   which a reader painting focus answers.
// The reading is synchronous, inside the `focus()` that moved
// them and ahead of every listener below the document or the stage, so a reader that
// redraws on it does so before the route that moved them measures its landing. A
// reader that moves them itself starts a newer reading, and the older one goes to no
// reader after it, so none hears the two out of order.
//
// Focus that leaves a node for another and comes back to it is a new arrival there,
// though the readers never heard it leave: the Threads list given focus hands it on to
// the title the user was already on, inside the list's own `focus`, before the
// list's `focusin`. A focus that leaves for nowhere and returns, as a window losing
// and regaining focus does, is none.
const readers = new Set<LocationReader>();
export const onCurrentLocation = (read: LocationReader) => {
  readers.add(read);
  return () => readers.delete(read);
};
let published: WeakRef<Element> | null = null;
let departed = false;
let readings = 0;
// Paint follows the same current location as keyboard routing. Native :focus also matches
// retargeting shadow hosts and the intermediate node of a held label press, neither
// of which receives that input. Dedicated attributes leave component classes with
// their owners. Public shadow parts expose both marks too, so vendor-part rules
// can choose a carrier on the actual focus ancestry rather than its whole host.
// Current location is synchronous, but its paint uses the gesture's final destination:
// a layer can return focus in one microtask and move it again in another during one
// gesture. Painting those intermediate arrivals would restore unchanged marks.
//
// A box that shows the focus of a control inside it, as a choice rings its radio, is
// named by the control (`--lf-focus-box`, base.css), and the paint marks it
// `data-lf-control-focus`, with `data-lf-control-focus-visible` while the focus is
// visible. So no rule asks with `:has()` where focus is, which made each focus move
// restyle much of the page in Chromium (`leaf-css/no-has-focus`). The paint
// reads the name when focus reaches the control, when the control's ancestry changes,
// and when one of its own attributes does, as a panel view's does as it leaves; reading
// it on every paint would force a style pass after each change to the tree
// (`watchFocusPaintIn`).
let paintDestination: WeakRef<Element> | null = null;
let paintedFocus: Element | null = null;
let paintedWithin = new Set<Element>();
let paintedVisible: Element | null = null;
let paintedVisibleWithin = new Set<Element>();
let boxRead: Element | null = null;
let paintedBox: Element | null = null;
let paintedBoxVisible = false;
// The paint's own writes on the control are no change to the box it names, nor is its
// inline style, which an editor such as CodeMirror rewrites on each keystroke and no
// rule's selector reads.
const UNNAMING = /^(data-lf-(control-)?focus|part$|style$)/;
const boxNamed = new MutationObserver((records) => {
  if (records.every(({ attributeName }) => UNNAMING.test(attributeName ?? ""))) return;
  boxRead = null;
  queueFocusPaint();
});
// Modality can change the cue without moving the destination. Paint readers need
// that change too; navigation readers must not hear it as another focus move.
const visibilityReaders: Set<() => unknown> = new Set();
export const onFocusVisibility = (read: () => unknown) => {
  visibilityReaders.add(read);
  return () => visibilityReaders.delete(read);
};
// The marks the paint writes while the focus is visible, which every rule drawing a
// focus ring on a box's ::after keys on, so a reader that must see such a ring arrive
// watches for them (box-motion.js).
export const VISIBLE_FOCUS_MARKS = [
  "data-lf-focus-visible",
  "data-lf-control-focus-visible",
];
function markFocus(node: Element, name: string, present: boolean) {
  keeps(node, `data-lf-${name}`, present ? "" : null);
  // Removing an absent token still rewrites the attribute.
  if (!present) {
    if (node.part.contains(`lf-${name}`)) node.part.remove(`lf-${name}`);
  } else if (
    node.getRootNode().nodeType === Node.DOCUMENT_FRAGMENT_NODE &&
    node.hasAttribute("part")
  )
    node.part.add(`lf-${name}`);
}
// The keyboard cue's destination, read before or after its attributes are painted.
// Current location and its visibility are separate: a click keeps a control as the
// keyboard destination without advertising a keyboard cue. The browser owns
// focus-visible (including text entry and modality changes on the same node).
// Closed text-field roots expose their host, not the focused editor; text
// entry always needs a cue, as it does for native editors. A frame never matches
// :focus-visible on its host, so it takes the platform's rule from the inputs: visible
// unless a press put the user there (`inputInFrame`).
export function visibleFocus(node: Element | null = focused()) {
  return node &&
    node !== document.body &&
    node !== document.documentElement &&
    (node.matches(":focus-visible") ||
      node.matches(TEXT_BOX) ||
      (node.localName === "iframe" && !pressLed()))
    ? node
    : null;
}
// The box that shows `node`'s focus: the nearest around it that matches the selector
// `node` names in `--lf-focus-box`, short of the document roots, or none. A name that
// isn't a selector, such as a quoted one, is reported and names no box, so the rest of
// the paint still runs.
export function focusBox(node: Element) {
  const selector = getComputedStyle(node).getPropertyValue("--lf-focus-box").trim();
  if (!selector) return null;
  try {
    for (
      let box = renderedParent(node);
      isElement(box) && box !== document.body && box !== document.documentElement;
      box = renderedParent(box)
    )
      if (box.matches(selector)) return box;
  } catch (error) {
    reportError(error);
  }
  return null;
}
function paintFocus(node: Element | null) {
  const next =
    node === document.body || node === document.documentElement ? null : node;
  if (next !== paintedFocus) {
    if (paintedFocus) markFocus(paintedFocus, "focus", false);
    if (next) markFocus(next, "focus", true);
    paintedFocus = next;
    boxNamed.disconnect();
    if (next) boxNamed.observe(next, { attributes: true });
  }
  const within = new Set<Element>();
  // The document roots are in every element's ancestry, but no control draws
  // their marks. Leaving them out also avoids withdrawing and restoring the
  // same root marks when focus passes through a native drop in one gesture.
  for (
    let owner = next;
    owner && owner !== document.body && owner !== document.documentElement;
    owner = renderedParent(owner)
  )
    within.add(owner);
  let moved = within.size !== paintedWithin.size;
  for (const owner of paintedWithin) {
    if (within.has(owner)) continue;
    markFocus(owner, "focus-within", false);
    moved = true;
  }
  for (const owner of within) {
    if (!paintedWithin.has(owner)) markFocus(owner, "focus-within", true);
  }
  paintedWithin = within;
  const visible = visibleFocus(next);
  const visibilityChanged = visible !== paintedVisible;
  if (visibilityChanged) {
    if (paintedVisible) markFocus(paintedVisible, "focus-visible", false);
    if (visible) markFocus(visible, "focus-visible", true);
    paintedVisible = visible;
  }
  const visibleWithin = visible ? within : new Set<Element>();
  for (const owner of paintedVisibleWithin) {
    if (!visibleWithin.has(owner)) markFocus(owner, "focus-visible-within", false);
  }
  for (const owner of visibleWithin) {
    if (!paintedVisibleWithin.has(owner))
      markFocus(owner, "focus-visible-within", true);
  }
  paintedVisibleWithin = visibleWithin;
  const box = !next ? null : next === boxRead && !moved ? paintedBox : focusBox(next);
  boxRead = next;
  const boxVisible = Boolean(box && visible);
  if (paintedBox && paintedBox !== box) {
    markFocus(paintedBox, "control-focus", false);
    if (paintedBoxVisible) markFocus(paintedBox, "control-focus-visible", false);
  }
  if (box && box !== paintedBox) markFocus(box, "control-focus", true);
  if (box && (box !== paintedBox || boxVisible !== paintedBoxVisible))
    markFocus(box, "control-focus-visible", boxVisible);
  paintedBox = box;
  paintedBoxVisible = boxVisible;
  if (visibilityChanged) for (const read of visibilityReaders) read();
}
// Retained moves preserve native focus without emitting a focus event. Recompute
// only its derived ancestry when the rendered tree changes, including slot moves.
// Attribute paint is outside this observation, so it cannot schedule itself.
//
// A destination still drawn into the tree but no longer holding focus, and not held
// by a label press, has had focus leave it for nowhere, and the `focusout` reading
// that decides whether that was a drop or a move has yet to run. Its ancestry is no
// current location until then, so the paint keeps what it drew and that reading repaints:
// painting the node where a change has just moved it would draw marks the reading
// takes straight back off.
const refreshFocusPaint = () => {
  const node = paintDestination?.deref();
  if (node?.isConnected && node !== deepFocus() && node !== heldByLabel()) return;
  if (node?.isConnected) watchCurrentLocationAround(node);
  paintFocus(node?.isConnected ? node : null);
};
let returnPaintPending = false;
const paintAfterScript = () => {
  if (!returnPaintPending) refreshFocusPaint();
};
const queueFocusPaint = () => afterScript(paintAfterScript);
// Settle a frame-deferred return paint early when a layout reader (such as `box-motion`
// measuring a send before `nextRender`) needs final focus marks before measuring.
export function flushFocusPaint() {
  if (!returnPaintPending) return;
  returnPaintPending = false;
  refreshFocusPaint();
}
const queueReturnFocusPaint = () => {
  if (returnPaintPending) return;
  returnPaintPending = true;
  nextRender(flushFocusPaint);
};
const paintRoots = new WeakSet<Node>();
function watchFocusPaintIn(root: Node) {
  if (paintRoots.has(root)) return;
  paintRoots.add(root);
  new MutationObserver(queueFocusPaint).observe(root, {
    childList: true,
    subtree: true,
  });
  root.addEventListener("slotchange", queueFocusPaint);
}
function publish(node: Element | null, cause: CurrentLocationCause) {
  if (press && cause === "press" && !takenOver && node?.matches(TAB_PANEL)) {
    // The focus marks leave the element the press took the user off.
    paintDestination = null;
    queueFocusPaint();
    if (press.released) {
      passing = node;
      setTimeout(() => passPanel(node));
    }
    return;
  }
  if (node && press && !press.released) takenOver = true;
  watchCurrentLocationAround(node);
  paintDestination = node && new WeakRef(node);
  // A command-reference return may precede the command's own focus move in this
  // gesture. Its ring waits for the frame; a forward move supersedes that return
  // and still paints after the current script, before the next frame is shown.
  if (cause === "return") queueReturnFocusPaint();
  else {
    returnPaintPending = false;
    queueFocusPaint();
  }
  syncKeyboardFocus();
  if (node === (published?.deref() ?? null) && !departed) return;
  departed = false;
  const left = published?.deref() ?? null;
  const reading = ++readings;
  currentLocation.value = reading;
  // A drop leaves the place where readers last heard the user was, so the next
  // reading, the owner putting them back there included, is told against it.
  if (cause === "drop") departed = true;
  else published = node && new WeakRef(node);
  if (node) placeInput = "focus";
  // What a reader places is its own act: it names its own cause, and it is a newer word
  // to a hold even inside a hold's restore.
  const was = { placing, restoring };
  [placing, restoring] = [null, false];
  try {
    for (const read of readers) {
      // Each reader answers alone: one that throws is reported and the rest still hear.
      try {
        read(node, cause, left);
      } catch (error) {
        reportError(error);
      }
      if (readings !== reading) return;
    }
  } finally {
    placing = was.placing;
    restoring = was.restoring;
  }
}
// The press the user last made, as weak readings of the nodes under it, until a
// key follows it. Remembering the input modality does not own the old markup.
let pressedPath: PressedPath | null = null;
// Whether a node is what that press asked for: a node under it, or the control of a
// label under it, which the platform focuses at the press's click.
const pressedOn = (node: Element | null) =>
  pressedPath !== null &&
  pressedPath.some((ref) => {
    const at = ref.deref();
    return at === node || (isHTML(at, "label") && at.control === node);
  });
// Whether the user's latest input was a press rather than a key, so that a `move` is a
// route a press began: what the platform's `:focus-visible` guesses from, read here
// from the inputs themselves. No input yet reads as no press.
export const pressLed = () => pressedPath !== null;
// The Tab the user is pressing, from its keydown until the task that moves them ends.
let stepping: KeyboardEvent | null = null;
// Focus coming out of a dialog or popover that no longer stands is that layer handing it
// back as it closes, whether the platform or the layer's owner moves it. A nonmodal
// dialog closing hands focus back too, so a dialog stands while it is `open`, modal or
// not, and a popover while it is a native layer.
const leftClosedLayer = (left: unknown) => {
  const layer = isElement(left) ? left.closest("dialog, [popover]") : null;
  return (
    layer !== null && !((isHTML(layer, "dialog") && layer.open) || isNativeLayer(layer))
  );
};
const cause = (node: Element | null, left: unknown = null): PlacementCause =>
  placing ??
  (leftClosedLayer(left)
    ? "return"
    : pressedOn(node)
      ? "press"
      : stepping
        ? "step"
        : "move");
// One move fires once at the document and again at each stage it crosses into.
const read = new WeakSet<Event>();
function readFocusEvent(event: Event) {
  if (!("relatedTarget" in event)) return;
  if (read.has(event)) return;
  read.add(event);
  // A closing layer’s temporary focus is not a new current location (`closeLayer`), nor is
  // the reading block briefly focused to set where Tab starts in `landAtReading`.
  if (closing || landingReading) return;
  // A node briefly focused during a label press is not a new current location; a
  // runtime placement during the press ends it, as does focus reaching the label's
  // control, where the press lands.
  if (heldByLabel()) {
    if (placing === null && deepFocus() !== labelPress?.label.control) return;
    finishLabelPress();
  }
  if (!restoring && !(placing === null && leftClosedLayer(event.relatedTarget)))
    placements += 1;
  const at = deepFocus();
  lastLocation = at && new WeakRef(at);
  publish(at, cause(at, event.relatedTarget));
}
// A tab panel has a Tab stop so the keyboard can reach and scroll what it holds. The
// browser focuses the nearest focusable box around whatever a press lands on, so a
// press on the panel's words, or on anything in it that takes no focus, focuses the
// panel. The user pressed what the panel holds, not the panel, so the press lands where
// it would without the panel's stop: on the nearest other box around the panel that a
// press focuses, or nowhere, as a press on a plain page's words does. That holds when the
// keyboard had put them on the panel before the press. The caret stays where they
// pressed, and walks and the reading keys start from it (readings/reading-regions.js). To comment
// on the panel, the user steps onto it with the keyboard.
// DOM focus stays on the panel until the press is released. Moved inside the press's own
// focus event, focus ends the drag selection the press starts in Chromium and WebKit; a
// task later every engine keeps it, but Chromium can deliver a quick click's release
// before that task, and the press's other ends read DOM focus at the release, as the
// comment bar does as it stands down (annotations/composing/surface.js), so the pass runs first of
// them. Until then every reading of where the user is, holds included, reads where the
// press will land, and no reader hears the panel. A tap focuses at its click, after its
// release, and lands a task later, since Chromium drops the tap's caret when focus moves
// while it focuses. A placement or a key that moves the user during the press takes over
// from it.
// Rejected: keeping the panel as where the user is. A panel holds most of a page that
// has one, so a press almost anywhere made `c` comment on the whole panel, with no ring
// to show it. Rejected too: passing on the stop reach.js lends an overflowing box in the
// same way. A widget's scrollport wears that stop, as a diff's code does, and a press on
// a widget's contents is what puts the user in its keys (keyboard/scopes.js).
const TAB_PANEL = "[role='tabpanel']";
// Whether a placement or a key moved the user during the press under way.
let takenOver = false;
// The panel a tap focused, until it lands a task later.
let passing: Element | null = null;
const PRESS_FOCUSES = `${TAB_STOP}, [tabindex], iframe`;
// Where a press on what `panel` holds lands: the nearest box around it that a press
// focuses and that is no tab panel, or nowhere.
function landing(panel: Element) {
  for (
    let up = renderedParent(panel);
    isElement(up) && up !== document.body;
    up = renderedParent(up)
  )
    if (up.matches(PRESS_FOCUSES) && !up.matches(TAB_PANEL) && drawn(up)) return up;
  return null;
}
// Whether `at` is a tab panel around what press `by` pressed, with nothing since moving
// the user.
const pressedPanel = (at: Element | null, by: Press | null): at is Element =>
  at !== null &&
  by !== null &&
  !takenOver &&
  at.matches(TAB_PANEL) &&
  by.path.includes(at);
function passPanel(panel: Element) {
  if (passing === panel) passing = null;
  if (labelPress || deepFocus() !== panel) return;
  // WebKit drops the caret with the focus of the box around it.
  const selection = getSelection();
  const caret = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const up = landing(panel);
  if (up) focusDestination(up, "press");
  else blurFocused();
  if (caret && !selection?.rangeCount) selection?.addRange(caret);
}
// The node standing for focus on `at`: where a press on a tab panel's contents will land.
const standingFor = (at: Element | null) =>
  at === null
    ? null
    : at === passing || (!press?.released && pressedPanel(at, press))
      ? (landing(at) ?? document.body)
      : at;
// Entering a component subscribes this owner to its subsequent internal moves.
// Those moves do not reach the document; guessing them at the next input would
// make their cause depend on the old node's later ancestry and lifetime.
function watchCurrentLocationAround(node: Element | null) {
  for (let at = node; at; at = renderedParent(at)) {
    const root = at.getRootNode();
    if (focusRoot(root)) watchCurrentLocationIn(root);
  }
}
// A shadow root reads the moves inside it, which reach the document as no event.
// Subscribe on captured focus, before a component's handler forwards first entry
// within its root and suppresses the original focusin. Stages can subscribe earlier;
// retained moves without an event subscribe through the paint ancestry reading.
function enter(event: Event) {
  if (read.has(event)) return;
  read.add(event);
  watchCurrentLocationAround(deepFocus());
}
export function watchCurrentLocationIn(root: Node) {
  root.addEventListener("focus", enter, true);
  root.addEventListener("focusin", readFocusEvent, true);
  watchFocusPaintIn(root);
}
watchCurrentLocationIn(document);
watchCurrentLocationAround(deepFocus());
// Focus the document took before this module loaded, as `autofocus` gives it, fired no
// event it heard, so its paint starts from it. The platform's `:focus-visible` says
// whether an element wears its ring, but never a frame, whose ring follows the input
// that put the user there (`visibleFocus`), which this module did not hear. A frame
// starts as a press into it leaves it (`inputInFrame`), without a ring the user may
// not have asked for, and its next reported input decides.
{
  const at = deepFocus();
  if (at && at !== document.body) {
    published = new WeakRef(at);
    lastLocation = new WeakRef(at);
    if (isHTML(at, "iframe")) pressedPath = [new WeakRef(at)];
    paintDestination = new WeakRef(at);
    queueFocusPaint();
  }
}
// Leaving for nowhere from a node still drawn is the user's own move, and so a
// placement: body holds no stop, so a press on the page's words takes focus off the
// control and puts it nowhere with no `focusin` to count, and a hold still waiting
// would pull the user back from the words they chose. It is not a drop either, so the
// node is forgotten as where they were: a later change removing it drops nobody. A node
// a change hid or replaced is not drawn once it blurs, which leaves it the dropped place
// above rather than a move, and a window losing focus leaves the document's focus where
// it was.
document.addEventListener(
  "focusout",
  (event) => {
    if (landingReading) return;
    // A component can forward entry and leave nobody focused, without a focusin.
    // The related target names an intended arrival; read where focus ended below.
    if (event.relatedTarget !== null) departed = true;
    const left = eventSource(event);
    if (!isElement(left)) return;
    lastLocation = new WeakRef(left);
    if (restoring) return;
    const departure = readings;
    // Native pointer focus can checkpoint microtasks between departure and arrival.
    // Read after that task, when an intended arrival has either completed or failed.
    setTimeout(() => {
      if (readings !== departure) return;
      const at = document.activeElement;
      // Focus a frame's own document took reaches this one with no `focusin`, so the
      // frame is read as where the user now stands, not the node they left.
      if (at !== null && isHTML(at, "iframe")) return reconcile(null, null);
      if (at !== null && at !== document.body) return;
      if (heldByLabel()) return;
      if (!drawn(left)) return publish(null, "drop");
      // A borrowed body stop leaving for nowhere is the release itself, not
      // another placement after the caller began waiting for its return.
      if (left !== document.body) placements += 1;
      if (lastLocation?.deref() === left) lastLocation = null;
      publish(null, cause(null));
    });
  },
  true,
);
// A Tab moves the user as its keydown's default action, in the same task, and a handler
// standing in for the browser moves them inside the keydown itself, so the step ends
// with the task; holding Tab down repeats the keydown and so the step.
const sequential = (event: KeyboardEvent) =>
  event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey;
// Where the user is, read again once a key's or a press's task ends, and once a
// click's does, since a tap focuses at the click that follows it rather than at its
// press. A component's roots join current location observation when focus first enters them;
// the final input reading also covers a label's held intermediate move. Leaving for
// nowhere is the `focusout` reading's, except from a frame, which focus leaves with no
// event here when a press on this document takes it back.
function reconcile(step: KeyboardEvent | null, pressed: PressedPath | null) {
  if (heldByLabel()) return;
  const deep = deepFocus();
  const at = deep === document.body ? null : deep;
  const was = published?.deref() ?? null;
  if (at === was || (!at && was?.localName !== "iframe")) return;
  placements += 1;
  lastLocation = at && new WeakRef(at);
  const input = { stepping, pressedPath };
  [stepping, pressedPath] = [step, pressed];
  try {
    publish(at, cause(at));
  } finally {
    stepping = input.stepping;
    pressedPath = input.pressedPath;
  }
}
// A press inside a frame goes to the frame's document, and focus follows it there with
// no event here: Firefox fires none at all, and Chromium only the window's `blur`. The
// frame's owner hears of each input from the frame's document, by its event `type`, and
// reports it here. A key or a press there is the user's latest input, which decides
// whether the frame wears its ring, and one that left focus in a frame the user was not
// yet on, which only a press does without an event here, puts them on the frame as a
// Tab into it would have.
export function inputInFrame(frame: HTMLIFrameElement, type: string) {
  if (deepFocus() !== frame) return;
  if (type === "keydown") pressedPath = null;
  else if (type === "pointerdown" || type === "touchstart")
    pressedPath = [new WeakRef(frame)];
  if (published?.deref() === frame) queueFocusPaint();
  else reconcile(null, pressedPath);
}
addEventListener(
  "click",
  () => {
    const pressed = pressedPath;
    setTimeout(() => {
      reconcile(null, pressed);
      queueFocusPaint();
    });
  },
  { capture: true, passive: true },
);
// The user's inputs, counted: a key, a press, a wheel, a touch, text entered, the
// window losing focus, as find-in-page takes it, or a step Back or Forward. Delayed work compares the count it
// began at (user-intent.js), as a hand-back waiting a frame for its target does. A scroll is none of these: the runtime's own landings fire
// it, and each of the user's ways of scrolling begins with one that is.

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

// Where the caret was, as a key went down, in each box the key went down in, before
// the box's own handling moved it. A command whose meaning hangs on the caret's place,
// as ↑ from the start of a box walks out of it, reads this rather than the caret the
// field has already moved by the time the command's row is asked. It holds until the
// task after the key's, so a row read outside a key falls back to the live caret.
let keyCarets: Map<Element, Caret> | null = null;
onUserInput((event) => {
  if (event.type !== "keydown") return;
  const carets = new Map<Element, Caret>();
  for (const node of event.composedPath()) {
    const caret = isElement(node) && readCaret(node);
    if (caret) carets.set(node, caret);
  }
  keyCarets = carets;
  setTimeout(() => {
    if (keyCarets === carets) keyCarets = null;
  });
});
export const caretAtKey = (node: Element) => keyCarets?.get(node) ?? null;
onUserInput((event) => {
  if (event.type !== "blur") return;
  landLabelPress();
  endPress(event, false);
});

// Which input last named a place to keep in a reflow: a pointer moving, pressing or
// wheeling over an item, or the keyboard, whose arrivals name the item focus is on. A
// key pressed with nothing focused, or at focus the user has scrolled away from
// (readings/user-place.js, `focusPlace`), names nothing, so the column the pointer last named
// stays the reader's for the command it runs and the let-go it starts with
// (readings/reading-place.js, `readingBlock`). It chooses which visible item holds a reflow, and
// supersedes no delayed move.
let placeInput = "focus";
let focusIsPlace: () => unknown = () => true;
export const declareFocusPlace = (read: typeof focusIsPlace) => {
  focusIsPlace = read;
};
for (const type of ["pointermove", "pointerdown", "wheel"])
  addEventListener(type, () => (placeInput = "pointer"), {
    capture: true,
    passive: true,
  });
// A repeated click can choose the focused destination without moving focus.
addEventListener(
  "click",
  (event) => {
    if (event.isTrusted && event.button === 0)
      placeInput = focused()?.contains(eventSource(event)) ? "focus" : "pointer";
  },
  { capture: true, passive: true },
);
export const recentPlaceInput = () => placeInput;

type Press = {
  pointerId: number;
  path: EventTarget[];
  ends: ((event: Event, completed: boolean) => (() => void) | void | null)[];
  overs: (() => void)[];
  released: boolean;
  clickClaimed: boolean;
};

// The primary pointer's press, from its `pointerdown` until it is over: its pointer and
// the nodes under its start, read after the event has gone, when the platform no longer
// reports its path. `onPress(start, path)` hears each press begin and returns what
// hears it end, as `end(event, completed)`, which may in turn return what hears it be
// over. A release completes it. Every other end does not: a cancel, which the browser
// sends when it took the press for something else, commonly a touch scroll; a native
// menu the press opened, which swallows the release; and the window losing it
// altogether. So a gesture judged where it starts and acted on where it ends reads both
// from one press.
//
// An ended press is `released` and still the one `pressing()` returns until the browser
// has delivered what its release owes: the compatibility `mouseup` and `click` (or
// `auxclick`) the page's controls act on. A mouse delivers them in the release's own
// task in every engine; a finger's tap only once the browser has recognised it, in a
// later task, and a drag none, nor does WebKit after a cancelled touch `pointerdown`.
// So the press is over at the task after its click; at the task after an end that owes
// none; at the task after any newer input, which no compatibility event of this press
// follows; and as the next press begins, before it, since the browser may deliver that
// press ahead of any task queued at the release. An owner keeps what it knows of one
// press against the press itself (`pressRecords`), so what it knows can't outlast it: a
// release a widget stops, or one let go off the window, still ends it here, where no
// widget's listener runs first.
let press: Press | null = null;
export const pressing = () => press;
const pressReaders: Set<
  (
    start: PointerEvent,
    from: EventTarget[],
  ) => ((end: Event, completed: boolean) => (() => void) | void | null) | null | void
> = new Set();
// Returns what stops hearing presses, for an owner torn down before the page is.
export const onPress = (
  read: (
    start: PointerEvent,
    from: EventTarget[],
  ) => ((end: Event, completed: boolean) => (() => void) | void | null) | null | void,
) => {
  pressReaders.add(read);
  return () => pressReaders.delete(read);
};
export type PressRecords<T> = {
  keep: (event: PointerEvent, value: T) => T;
  kept: () => T | null;
};

// What one owner knows of a press, kept against it: `keep(event, value)` at the press's
// own pointerdown records it, and `kept()` returns it until that press is over, then
// null. Another contact's pointerdown keeps nothing, since it is no part of the press.
export function pressRecords<T>(): PressRecords<T> {
  const records = new WeakMap<object, T>();
  return {
    keep(event, value) {
      if (press?.pointerId === event.pointerId && !press.released)
        records.set(press, value);
      return value;
    },
    kept: () => (press && records.get(press)) ?? null,
  };
}
// Whether a pointer event is the press under way's own: its pointer's events while it is
// down, and the release or cancel that ends it, but not that pointer hovering on after.
export const pressHolds = (event: PointerEvent) =>
  press !== null &&
  press.pointerId === event.pointerId &&
  (event.type !== "pointermove" || !press.released);
function overPress(ended: Press) {
  if (press !== ended) return;
  press = null;
  for (const over of ended.overs) over();
}
const overSoon = (ended: Press) => setTimeout(() => overPress(ended));
// A press that commits at its release, as the panel's field handing selected words to
// the comment box does, leaves the browser's own click after it to land on whatever the
// release put under the pointer. The release claims that click, the one the press under
// way owes; a keyboard's carries no count and is never it.
export const claimReleaseClick = () => {
  if (press) press.clickClaimed = true;
};
document.addEventListener(
  "click",
  (event) => {
    if (!press?.clickClaimed || !event.isTrusted || pressIsKeyboardActivation(event))
      return;
    press.clickClaimed = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  },
  { capture: true },
);
const clickEvents: readonly ("click" | "auxclick")[] = ["click", "auxclick"];
for (const type of clickEvents)
  addEventListener(
    type,
    (event) => {
      if (press?.released && event.isTrusted && !pressIsKeyboardActivation(event))
        overSoon(press);
    },
    { capture: true, passive: true },
  );
onUserInput((event) => {
  if (press?.released && event.type !== "pointerdown") overSoon(press);
});
// A press away from a surface puts it away: a primary press that begins outside it and
// completes outside it, `away(path)` reading each end's composed path. That is how the
// platform judges its own light dismissal (a popover's, a dialog's `closedby`), so a
// drag that starts outside and ends inside, or inside and ends outside, leaves the
// surface open, a touch scroll the browser cancels puts nothing away, and a finger and
// a mouse are one route. A secondary press, which opens a context menu on one platform
// before its release and after it on another, puts nothing away. The surface goes as
// the press completes, after the press's own handlers have read the scene it began in,
// and before its click, which may open what replaces it; `dismiss(path, from)` hears
// both ends' paths. Every surface that goes on a press elsewhere goes by this, rather
// than by a listener of its own on `pointerdown`, `mousedown` or `click`, each of which
// judged a different press. A surface decides for itself whether a press a pointer
// mode claims, a stroke or a capture, is one away from it. A control standing in for a
// place elsewhere (`standsFor`), as the beacon stands for the comment box it points at
// (annotations/annotation-overlay/writing-beacon.js), is pressed at that place: its path is the
// place's, so pressing it puts away nothing a press in the place would keep.
const standIns: WeakMap<Element, () => Element | null> = new WeakMap();
export const standsFor = (control: Element, place: () => Element | null) => {
  standIns.set(control, place);
};
const pressedAt = (path: EventTarget[]): EventTarget[] => {
  const control = path.find((node) => node instanceof Element && standIns.has(node));
  const place = control instanceof Element ? standIns.get(control)?.() : null;
  if (!place) return path;
  const at: EventTarget[] = [];
  for (let node = place as Node | null; node; node = renderedParent(node))
    at.push(node);
  return [...at, document, window];
};
export const onPressAway = (
  away: (path: EventTarget[]) => boolean,
  dismiss: (path: EventTarget[], from: EventTarget[]) => void,
) =>
  onPress((start, begun) => {
    const from = pressedAt(begun);
    return start.button === 0 && away(from)
      ? (end, completed) => {
          const path = pressedAt(end.composedPath());
          if (completed && away(path)) dismiss(path, from);
        }
      : null;
  });
addEventListener(
  "pointerdown",
  (event) => {
    if (!event.isPrimary) return;
    if (press) {
      // The press before is over as this one begins: one still owed its click, or one
      // whose release never came, as one let go off a window that never heard it, which
      // ends here as one that did not complete.
      const before = press;
      endPress(event, false);
      overPress(before);
    }
    const path = event.composedPath();
    const begun: Press = {
      pointerId: event.pointerId,
      path,
      ends: [],
      overs: [],
      released: false,
      clickClaimed: false,
    };
    press = begun;
    takenOver = false;
    begun.ends.push(() => {
      const at = deepFocus();
      if (pressedPanel(at, begun)) passPanel(at);
    });
    for (const read of pressReaders) {
      const end = read(event, path);
      if (end) begun.ends.push(end);
    }
    if (event.button !== 0 || labelPress) return;
    const label = path.find(
      (node): node is HTMLLabelElement =>
        isHTML(node, "label") && node.control !== null,
    );
    const held = label && deepFocus();
    if (!label || !held || held === document.body) return;
    labelPress = { held, pointerId: event.pointerId, label };
  },
  { capture: true, passive: true },
);
function endPress(event: Event, completed: boolean) {
  if (!press) return;
  const ended = press;
  if (!ended.released) {
    ended.released = true;
    for (const end of ended.ends) {
      const over = end(event, completed);
      if (over) ended.overs.push(over);
    }
  }
  if (!completed) overSoon(ended);
}
const pointerEnds: readonly ("pointerup" | "pointercancel")[] = [
  "pointerup",
  "pointercancel",
];
for (const type of pointerEnds)
  addEventListener(
    type,
    (event) => {
      if (
        event.pointerId === labelPress?.pointerId &&
        (type === "pointercancel" || !event.composedPath().includes(labelPress.label))
      )
        landLabelPress();
      if (event.pointerId === press?.pointerId) endPress(event, type === "pointerup");
    },
    { capture: true, passive: true },
  );
addEventListener(
  "contextmenu",
  (event) => {
    landLabelPress();
    endPress(event, false);
  },
  { capture: true, passive: true },
);
addEventListener("click", landLabelPress, { capture: true, passive: true });

// A key ends a label press, since it changes the input the user works with: they go back
// on the element the press held them on, before the key's dispatch and default run,
// and the key's own route reads that element as its target (`recoveredLabelFocus`).
const recoveredLabelKeys = new WeakMap<KeyboardEvent, Element>();
export const recoveredLabelFocus = (event: KeyboardEvent) =>
  recoveredLabelKeys.get(event) ?? null;
addEventListener(
  "keydown",
  (event) => {
    const at = deepFocus();
    // A field the user types in is theirs whatever it takes to see it, and a keystroke
    // pays for no read of the page's geometry. Tab types nothing, so it lets go of a
    // field the user can't see (panel/page-keys/controller.js) and names nothing.
    const typing = typesText(at) && event.key !== "Tab";
    if (at !== document.body && (typing || focusIsPlace())) placeInput = "focus";
    const recovering = labelPress;
    if (!recovering || event.isComposing || MODIFIER_KEYS.includes(event.key)) return;
    const active = deepFocus();
    finishLabelPress();
    const { held } = recovering;
    if (active === held || !held.isConnected) return;
    focusDestination(held, "return");
    if (deepFocus() === held) recoveredLabelKeys.set(event, held);
  },
  true,
);

for (const type of ["keydown", "pointerdown", "wheel", "touchstart"])
  addEventListener(
    type,
    (event) => {
      if (type === "pointerdown")
        pressedPath = event.composedPath().map((node) => new WeakRef(node));
      else if (type === "keydown") {
        pressedPath = null;
        // A key gives the node focus is already on its ring with no focus event, and a
        // rule reading the mark can style that key's own default, as a fold Enter
        // closes from the keyboard skips its motion, so the mark lands before it.
        queueFocusPaint();
      }
      stepping = null;
      if (type === "keydown" || type === "pointerdown") {
        const step = event instanceof KeyboardEvent && sequential(event) ? event : null;
        const pressed = pressedPath;
        stepping = step;
        setTimeout(() => {
          if (step && stepping === step) stepping = null;
          reconcile(step, pressed);
          queueFocusPaint();
        });
      }
      const at = deepFocus();
      if ((at && at !== document.body) || heldByLabel()) return;
      lastLocation = null;
      publish(null, cause(null));
    },
    { capture: true, passive: true },
  );
// The box that wears the focus ring for `node`. A rule that rings a control's face
// rather than the control declares it there, `--lf-wears-ring: 1` (base.css), as a
// playground's choice rings its radio and words together; the nearest such box around
// the control is the one. Anything else wears its own. Those rules ring the face of the
// control the focus paint marks, so only that control has one, and a landing made in the
// focus task finds it only after the paint (`rowWalk`, records/walk-position.js). Reading the
// ring must not paint an intermediate focus destination: a return in the same
// task would otherwise remove and restore the previous focus marks.
export function ringBox<T extends Element | Range>(node: T): T | Element {
  if (!isElement(node) || !node.matches(":focus, [data-lf-focus]")) return node;
  for (let box = renderedParent(node); isElement(box); box = renderedParent(box))
    if (getComputedStyle(box).getPropertyValue("--lf-wears-ring") === "1") return box;
  return node;
}
// A focus place excludes inert content, even while its closing animation paints it.
// Drawn counts `visibility: hidden` as hidden: a node under it keeps focus for a frame
// and then the browser blurs it to the body, as it does a node under `display: none`.
export const drawn = (node: Element | null | undefined) =>
  node?.isConnected &&
  !excludedByInert(node) &&
  node.checkVisibility({ visibilityProperty: true });
// The node hidden or removed by a change that left the user with no current location.
const dropped = () => {
  const at = deepFocus();
  if (at && at !== document.body) return null;
  const node = lastLocation?.deref();
  return node && !drawn(node) ? node : null;
};
// What makes a control like another to a user who comes back for it, as Remove for
// Remove: its tag and its classes, as a selector.
export const likeSelector = (control: Element) =>
  control.localName +
  [...control.classList].map((name) => `.${CSS.escape(name)}`).join("");

// A list of keyed items names its place by `key`, the attribute each item carries. The
// hold then reads the item the user is in and the order of every item at the hold,
// and its restore, after the held node, tries the item now carrying the same key, then
// the nearest item that survived after it, then before it, before the caller's own
// stand-ins: the user is never left on the body because the row they were on left the
// list. Where focus won't land on one, the restore goes on to the next. With `alike`
// false it lands on the item itself, a stop lent where it is no control, and never on
// a control in it chosen by its tag and classes nor on one a boxless item draws first:
// where an item takes no focus, it tries the next node its key marks, then the next
// key's, and it restores only while the user's focus is lost, first where they last
// stood (the header's account of a widget's hold). `owns` says which keyed items are
// the scope's own, where a scope holds another's, as a widget holds a nested widget
// whose keys are its own.
export function holdFocus(
  scope: Element,
  {
    key = null,
    alike = true,
    owns = () => true,
  }: { key?: string | null; alike?: boolean; owns?: (item: Element) => boolean } = {},
): FocusRestore | null {
  const node = heldIn(scope);
  if (!node) return null;
  const restore = holdOn(node, { itself: !alike });
  // A widget's hold leaves focus that isn't lost where the user has it, before any
  // search of the items. The place last heard of can be one they have since left, as
  // for a frame they went on into.
  const guarded = (each: FocusRestore): FocusRestore =>
    alike
      ? each
      : (...standIns) => (focusLost() ? each(...standIns) : deepFocus() === node);
  if (!key) return guarded(restore);
  const isItem = (each: Element) => each.matches(`[${key}]`) && owns(each);
  let item: Element | null = node;
  while (item && !isItem(item)) item = renderedParent(item);
  if (!item || item === scope || !renderedUnder(item, scope)) return guarded(restore);
  // The items are read in the tree the held one stands in, which is the scope's own or a
  // shadow tree inside it.
  const tree = item.getRootNode() === scope.getRootNode() ? scope : item.getRootNode();
  const items = () =>
    [...tree.querySelectorAll(`[${key}]`)].filter(
      (item) => renderedUnder(item, scope) && owns(item),
    );
  // A key marking several nodes of one place counts once, where it first stands.
  const keys = [...new Set(items().map((each) => each.getAttribute(key)))];
  const at = keys.indexOf(item.getAttribute(key));
  const order = [keys[at], ...keys.slice(at + 1), ...keys.slice(0, at).reverse()];
  // In an item, the control like the one the user was on, as Remove for Remove, read
  // in the item's own tree, or the item itself where it holds none. Where the user was
  // in a host's shadow tree, as on a copy button's own button, the way down to that
  // node, one control like it per tree, so the restore lands where keys reach the
  // control and not on a host that takes focus and passes no key on.
  // Not lib/shadow-tree.js's `hostIn`, which answers null where the climb leaves the item's tree:
  // this keeps the outermost host it reached.
  let control = node;
  const within: string[] = [];
  while (control.getRootNode() !== item.getRootNode()) {
    const host = shadowHost(control.getRootNode());
    if (!host) break; // Slotted document controls already name their native kind.
    within.unshift(likeSelector(control));
    control = host;
  }
  const like = likeSelector(control);
  const inside = (place: Element) => {
    for (const selector of within) {
      const next = place.shadowRoot?.querySelector(selector);
      if (!drawn(next)) break;
      place = next as Element;
    }
    return place;
  };
  const [same, ...rest] = order;
  return guarded((...standIns) => {
    // The items now present, by key, read once for the whole restore: a list whose keys
    // all changed tries every held key against it.
    let byKey: Map<string | null | undefined, Element[]> | null = null;
    const keyed = (value: string | null | undefined) => {
      if (!byKey) {
        byKey = new Map();
        for (const each of items()) {
          const at = each.getAttribute(key);
          let group = byKey.get(at);
          if (!group) {
            group = [];
            byKey.set(at, group);
          }
          group.push(each);
        }
      }
      return byKey.get(value) ?? [];
    };
    // The drawn item keyed so, where a hidden copy of it stands too. One key may mark
    // several nodes of one place, as a diff line's text and its gutter's Comment: the one
    // like the control the user was on, or holding one, comes first.
    // Read in the item's own tree, as `like` was (`eachRenderedElement`, entering no
    // host's root).
    const matching = (root: Element): Element | null => {
      if (root.matches(like) && drawn(root)) return root;
      let found: Element | null = null;
      eachRenderedElement(
        root,
        (child) => {
          found ??= matching(child);
        },
        () => null,
      );
      return found;
    };
    const find = (value: string | null | undefined) => {
      const found = keyed(value).filter(placeable);
      const alikeControl =
        found.find((each) => each.matches(like)) ?? found.map(matching).find(Boolean);
      return alikeControl ? inside(alikeControl) : (found[0] ?? null);
    };
    // The item keyed the same is the same place, so the caret goes with the user; a
    // neighbour is another place, which this hold lands on with no caret.
    const neighbour = (value: string | null | undefined) => () => {
      if (!alike)
        return keyed(value).some(
          (each) =>
            placeable(each) && focusDestination(each, "return", { itself: true }),
        );
      const place = find(value);
      return Boolean(place && focusDestination(place, "return"));
    };
    if (!alike) {
      // The user's own node where it survived, before any search of the items.
      if (drawn(node) && restore()) return true;
      return restore(
        ...keyed(same).filter(placeable),
        ...rest.map(neighbour),
        ...standIns,
      );
    }
    return restore(() => find(same), ...rest.map(neighbour), ...standIns);
  });
}
const heldIn = (scope: Element) => {
  const held = heldByLabel();
  if (held) return renderedUnder(held, scope) ? held : null;
  const currentLocation = standingFor(
    deepFocus(activeIn(scope.getRootNode()) ?? scope.ownerDocument.activeElement),
  );
  if (
    currentLocation &&
    currentLocation !== document.body &&
    renderedUnder(currentLocation, scope)
  )
    return currentLocation;
  // Asked of every node `move` inserts, so the cheap containment reading comes first.
  const node = lastLocation?.deref();
  return node && renderedUnder(node, scope) ? dropped() : null;
};

// Whether the user is in `scope`, across every shadow tree between them.
export const currentLocationIn = (scope: Node | null) => {
  const at = focused();
  return Boolean(at) && at !== document.body && renderedUnder(at, scope);
};

// Where a layer hands the user back when it closes: the control they had focused as it
// opened, or the one its opener names, as a menu row's door. Recorded once at the opening
// (`openLayer`) and read by the close (`openerOf`), so no layer keeps its own record.
// The body is nowhere, so a layer opened from it hands back nothing and lets go.
const openers = new WeakMap<object, Element | null>();
export function openLayer(layer: object, opener: Element | null = focused()) {
  openers.set(layer, opener && opener !== document.body ? opener : null);
}
export const openerOf = (layer: object) => openers.get(layer) ?? null;

// Closing a layer the user may be in and handing them on, as one act. `close` hides
// the layer and places nothing itself; whatever focus does while it runs, the platform's
// own hand-back as a dialog or popover closes included, reaches no reader of where the
// user is and is no placement. `land`, where the closer names one, then puts the
// user where the close takes them: `handBack(...)`, `letGo`, a route; that placement is
// heard and counted as any is. Where `land` names none and the close left the user on
// another node, as a platform hand-back does, readers hear it once as a `return`, which
// is the layer's own and no newer word to a hold. One the close hid them under and no
// landing put right is a drop, as any is.
//
// A close inside another, as a card closing while the page map that holds it closes,
// is part of that act: it lands nobody and tells nobody. The outer close's landing
// takes the user on, or where it names none, the first inner landing does.
let closing = 0;
let deferredLanding: (() => unknown) | null = null;
let landingLayer = false;
// A landing a closer builds away from its `closeLayer` call, as a surface's landing on
// an entry, which several closes share. It runs only as a close's landing: called at any
// other time it would be a layer return beside the close, which readers hear as a
// second move and holds read as a newer word, so it throws. Lint lets `handBack` stand
// only in a close's `land` argument or in a function this wraps (`layer-returns`).
export function layerLanding<A extends unknown[], R>(
  land: (...args: A) => R,
): (...args: A) => R {
  return (...args) => {
    if (!landingLayer)
      throw new Error("A layer's landing runs only as the layer closes");
    return land(...args);
  };
}
export function closeLayer(
  close: () => unknown,
  land: (() => unknown) | false | null = null,
) {
  closing += 1;
  let deferred = null;
  // A close inside a landing is no landing of its own while it hides.
  const landingAround = landingLayer;
  landingLayer = false;
  try {
    close();
  } finally {
    landingLayer = landingAround;
    closing -= 1;
    // The outermost close takes what an inner one deferred, whether or not it threw,
    // so no landing outlives the act it belonged to.
    if (!closing) [deferred, deferredLanding] = [deferredLanding, null];
  }
  if (closing) {
    if (land) deferredLanding ??= land;
    return;
  }
  const landing = land || deferred;
  if (landing) {
    const outer = landingLayer;
    landingLayer = true;
    try {
      landing();
    } finally {
      landingLayer = outer;
    }
  }
  const at = deepFocus();
  if (!at || at === document.body || at === published?.deref()) return;
  lastLocation = new WeakRef(at);
  publish(at, "return");
}

// The same reading with no scope, for an owner that learns which place it holds from
// the node: where the user is, or the node a change dropped them from. `null` where
// they have no current location, or on nothing a change took away.
export function holdCurrentLocation() {
  const at = focused();
  const node = at && at !== document.body ? at : dropped();
  return node ? { node, restore: holdOn(node) } : null;
}

// The node a hold carried the user to from the one it held, with the input count then:
// the same place under a new node, so work waiting on the held node follows it there
// while the user has done nothing since (user-intent.js).
const carried: WeakMap<Element, { from: Element; inputs: number }> = new WeakMap();
export const carriedFrom = (node: Element) => carried.get(node) ?? null;
const isCompletion = (value: StandInResult): value is PromiseLike<StandInDestination> =>
  value !== null &&
  typeof value === "object" &&
  "then" in value &&
  typeof value.then === "function";
function holdOn(held: Element, { itself = false } = {}): FocusRestore {
  const caret = readCaret(held);
  const began = placements;
  return (...standIns) => {
    if (placements !== began) return false;
    // A widget's hold tries where the user last stood, as where another hold put them
    // back, if it stands again, before the place it held: every widget's hold that
    // lost the same focus lands there, whichever runs first. Another hold keeps its
    // place over a closing layer's hand-back, which also moves where the user stood.
    const latest = itself ? lastLocation?.deref() : null;
    const back = latest && latest !== held && drawn(latest) ? [latest] : [];
    for (const standIn of [...back, held, ...standIns]) {
      // A reader of a restore before, or a function stand-in, that moved the user said
      // a newer word, and no later stand-in lands over it.
      if (placements !== began) return false;
      // A function runs as the owner's own act, so whatever it does with focus counts
      // as a placement to every other hold; only the move back to the held place does not.
      const place = typeof standIn === "function" ? standIn() : standIn;
      // An asynchronous owner lands under its original input intent before returning
      // the destination. Continue its caret only while that exact editor still holds
      // focus; a Promise is never permission to find or focus another stand-in.
      if (isCompletion(place))
        return place.then((destination) => {
          if (
            !isElement(destination) ||
            !drawn(destination) ||
            deepFocus() !== destination
          )
            return false;
          return land(() => {
            focusDestination(destination, "return", { caret });
            return landedOn(destination);
          });
        });
      if (place === true) return true;
      if (!isElement(place) || !placeable(place)) continue;
      // A label press holds the user on the node it held while it leaves DOM focus to
      // the platform, which may be moving it to the label's control as the press
      // begins: focusing the held node then would stop that move.
      if (place === held && (deepFocus() === held || heldByLabel() === held))
        return true;
      const landed = land(() => focusDestination(place, "return", { caret, itself }));
      if (landed) {
        // Two holds in a row with no input between carry the same place on, so the
        // record names the node the first one held.
        const before = carriedFrom(held);
        if (landed !== held)
          carried.set(
            landed,
            before?.inputs === inputCount()
              ? before
              : { from: held, inputs: inputCount() },
          );
        return true;
      }
    }
    return false;
  };
}
// Whether the user's focus is lost: on the body, or on a node no longer drawn.
const focusLost = () => {
  const at = deepFocus();
  return !at || at === document.body || !drawn(at);
};
const land = <T>(landing: () => T): T => {
  const was = restoring;
  restoring = true;
  try {
    return landing();
  } finally {
    restoring = was;
  }
};

// Where a printed key becomes text in the box.
export const typesText = inputs.typesText;

// Whether the user is actively typing: focus stands in a text-entry control or an IME
// composition is under way. Forced hard document reloads defer while this holds and run
// once focus leaves text entry and composition ends (`whenNotTyping`).
let composingNode: WeakRef<Node> | null = null;
const isComposing = () => {
  const node = composingNode?.deref() ?? null;
  if (!node) return false;
  if (!node.isConnected) {
    composingNode = null;
    return false;
  }
  return true;
};
const typingEndReaders = new Set<() => unknown>();
const notifyTypingEnded = () => {
  if (!typingEndReaders.size || isTyping()) return;
  for (const read of [...typingEndReaders]) {
    if (isTyping()) return;
    if (!typingEndReaders.has(read)) continue;
    typingEndReaders.delete(read);
    try {
      read();
    } catch (error) {
      reportError(error);
    }
  }
};
document.addEventListener(
  "compositionstart",
  (event) => {
    const source = event.composedPath()[0] ?? event.target;
    composingNode =
      source instanceof Node && source.isConnected
        ? new WeakRef(source)
        : new WeakRef(document.documentElement);
  },
  true,
);
document.addEventListener(
  "compositionend",
  () => {
    composingNode = null;
    setTimeout(notifyTypingEnded);
  },
  true,
);
onCurrentLocation(() => {
  if (typingEndReaders.size && !isTyping()) setTimeout(notifyTypingEnded);
});
export const isTyping = () => isComposing() || typesText(focused());
/** Run `callback` immediately when the user is not typing, or once focus leaves text
 * entry and any IME composition ends. Returns a cancel function. */
export const whenNotTyping = (callback: () => unknown) => {
  if (!isTyping()) {
    callback();
    return () => {};
  }
  typingEndReaders.add(callback);
  return () => {
    typingEndReaders.delete(callback);
  };
};

// Select options retain typeahead when an open custom list moves focus into an option.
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

// Landing the user in the document. One act at both ends of the ladder, and for every
// step that would otherwise leave them on Leaf's own apparatus, because being on an
// item out on the page and being on a panel button are the same state — the user
// holding something — reached from either side of the chrome. What those rungs do not
// share is the word, and neither word is the other's: leaving the chrome names where the
// user lands, since that is the whole of what the rung is for, and letting go of an obligation
// names the act, since they were on the page all along.
//
// Where they land is beside what they let go of, while they see it, since that is what
// they were reading; otherwise the block they are reading in the page region they last
// acted in (readings/reading-regions.js, `pageReadingRegion`), which is a reading of that region's
// current scroll rather than a place remembered from before the press: a surface closing
// moves the page under them, and what they can see when it has gone is the answer. Only
// the region is remembered, so no revision, repaint or reflow can strand the block.
//
// Focus and then blur, which is the pair and not either half. The focus moves the
// browser's sequential focus navigation starting point to the block, so the user's next
// Tab carries on from what they are reading rather than from the top of the document,
// which is where `document.body.focus()` puts it. The blur hands Space, PageDown, arrows,
// Home and End back to the page's own scroll box, which a focused block would keep.
//
// `releaseFocus` is the other half of the pair and the top of the document is the point of
// it: a page that has just arrived is not a page anybody has read yet, so its first Tab
// belongs at its first control rather than part-way through the prose that happens to be on
// screen. It is also the fallback here, for a page whose view holds nothing to land on,
// such as a run of figures, where the honest answer is that the user has no reading
// position for the browser to continue from. A region in that state still has one: the
// declared reading lands on its body (readings/reading-place.js, `landingPlace`).
let readingBlock: (from?: Element | null) => HTMLElement | null = () => null;
export function declareReading(read: typeof readingBlock) {
  readingBlock = read;
}
//
// It is the same pair on the body, which carries no tab stop of its own. A permanent
// `tabindex` on body was once how the let-go worked on a page too short to scroll, but it
// also made the body the focusable ancestor of every word: a click on a pane's text
// focused the body, and Chrome starts Space, PageDown and the arrows from the focused
// element before the node last pressed, so they scrolled the root, which a held
// workspace keeps still, and never the pane under the click. So the body borrows the stop
// for the focus that moves the starting point to the top, and gives it back on the blur.
export function releaseFocus() {
  focusDestination(document.body, "move");
  document.body.blur();
}

// Letting go of what the user is on, the current scope's Escape, is a landing that
// also closes what was shown beside that location: the thread card beside the target they held.
// Other landings reach the page without letting go of anything — `g p`, a surface
// closing — so the release is its own act rather than something read off focus leaving.
let released = () => {};
export function declareRelease(release: () => unknown) {
  released = release;
}
// Once: what the release ends may have let go already, as the thread card does when it
// closes with the focus inside it, and a second let-go would land the user again.
let letGoes = 0;
export function release() {
  const before = letGoes;
  released();
  if (letGoes === before) letGo();
}
// A landing on the page is the user going on to it, a `move`. It leaves them at nothing,
// beside what they let go of rather than anywhere else, and each reader `onLetGo` names
// hears that node once the landing is done (records/current-target.js, `walkOrigin`). A closer
// whose layer stands for a place on the page, as a thread card stands for its target,
// names that place as `from`, since the node focused in the layer is beside nothing.
const letGoReaders: Set<(from: Element) => unknown> = new Set();
export const onLetGo = (read: (from: Element) => unknown) => {
  letGoReaders.add(read);
  return () => letGoReaders.delete(read);
};
export function letGo(from: Element | null = focused()) {
  letGoes++;
  landAtReading(from);
  if (from && from !== document.body) for (const read of letGoReaders) read(from);
}
// The landing alone: the user at nothing, with Tab starting from the block read on
// screen beside `from`, as a move, so no hold takes the node they left for a place a
// change dropped them from. A return to a working place lands so where it puts focus
// nowhere (records/history.js, `returnPlace`).
let landingReading = false;
// A landing names no current location, but it does name where the user reads: the block
// Tab now starts from, or the body where none took focus. Readers of where the user reads,
// rather than where they stand, hear it (readings/reading-regions.js, `actedAt`).
const landingReaders: Set<(at: Element) => unknown> = new Set();
export const onLanding = (read: (at: Element) => unknown) => {
  landingReaders.add(read);
  return () => landingReaders.delete(read);
};
export function landAtReading(from: Element | null = null) {
  const held = focused() as HTMLElement | null;
  const block = readingBlock(from);
  // Focus `block` so Tab starts there, then blur it; readers hear that the user is at
  // nothing, as a move.
  let landedAt: Element = document.body;
  landingReading = true;
  try {
    const landed = block?.isConnected ? focusDestination(block, "move") : null;
    if (landed) {
      nativeFocusTarget(landed).blur();
      landedAt = block!;
    } else releaseFocus();
    // A page an open modal holds inert takes no focus, so the landing above moved nothing.
    held?.blur();
  } finally {
    landingReading = false;
  }
  placements += 1;
  lastLocation = null;
  for (const read of landingReaders) read(landedAt);
  publish(null, "move");
}

// Handing the user back when a layer closes with them inside it. The closer names where,
// most particular first — the control whose press opened the layer, the proxy the layer's
// subject has on the page, the door a folded toolbar shows in a control's place — and the
// user lands on the first that takes focus. The page's body is nowhere: an opener read
// while nothing held focus names no place to return to.
//
// A destination still in the document may not take focus yet: reconciliation can
// replace a control in the same task, and the paint the close asked for may still hold
// it hidden. So where none lands but one is still there, the list is read once more on
// the next frame. A destination then gone or hidden is gone for good — the layer it
// was in closed while this one was up — and the user lands where `letGo` puts them,
// which is also where a closer that names nothing sends them. Focus placed anywhere in
// that frame keeps its place: a user who moved on, or a caller that landed them itself,
// said the newer word. That is the placement count every hold reads, so a move between
// two nodes of one shadow tree counts as well.
export function handBack(...destinations: (FocusDestination | null | undefined)[]) {
  const places = destinations.flatMap((place) =>
    place && focusElement(place) !== document.body ? [place] : [],
  );
  // A reader of a landing that moved the user elsewhere said a newer word, and no
  // later destination lands over it.
  const landed = () => {
    const at = placements;
    return places.some((place) => {
      if (placements !== at) return true;
      return (
        placeable(focusElement(place)) && Boolean(focusDestination(place, "return"))
      );
    });
  };
  if (landed()) return;
  if (!places.some((place) => focusElement(place).isConnected)) {
    letGo();
    return;
  }
  // The close has already hidden its focused control. Give the next key the page
  // while a connected return target has one frame to become focusable again.
  const yielded = !drawn(deepFocus());
  if (yielded) releaseFocus();
  const began = placements;
  const pendingInput = inputCount();
  nextRender(() => {
    if (
      inputCount() !== pendingInput ||
      placements !== began ||
      (yielded && deepFocus() !== document.body) ||
      landed()
    )
      return;
    letGo();
  });
}
