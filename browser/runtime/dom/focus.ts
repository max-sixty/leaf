/* The live current-location state machine: placing focus with cause (`focusDestination`),
   observing focus moves across open shadow roots (`watchCurrentLocationIn`,
   `onCurrentLocation`, `focused`, `currentLocationIn`), lending temporary tab stops
   (`claimReachStop`, `releaseReachStop`) and a press's scroll box (`pressedScroller`),
   holding label presses,
   deferring tab-panel presses, tracking press-led modality (`pressLed`, `inputInFrame`)
   and where focus shows (`shownFocus`),
   and tracking recent place input (`declareFocusPlace`, `recentPlaceInput`).

   This module is the one reader of where the user is on the page. Every other reader
   of it asks this module: a reading that follows where they are calls `focused` through
   `get`, and a reader of what moved them there reads `onCurrentLocation`, whose causes
   are `return`, `press`, `step`, `move` and `drop`. A listener on the document or the
   window hears no move between two nodes of one shadow tree, which reaches it as no
   event, and a reader with a listener of its own would tell the runtime's returns from
   the keyboard's arrivals by a guess of its own. So this module listens in each root
   focus enters (`watchCurrentLocationIn`), and the lint (`js-focus-listener`) refuses a
   listener elsewhere on the document or the window that hears an element's focus.

   A component asks only about its own elements, with its view's `focusin` and
   `focusout` handlers. Effect UI hands a bubbling event to the innermost element with a
   handler, so a handler on an inner element keeps the event from an outer one. When a
   handler receives the event, the payload's `within` tells a move inside from an
   arrival or a departure. The component knows the moves it made itself from the focus
   Commands it ran, and a move inside a shadow tree among its elements leaves focus
   among them. Rejected: keeping a listener for each page-wide reader and having stages
   re-dispatch their moves to the document, which leaves every reader's own reading of
   the cause.

   It is also the one place that moves them. Every focus the runtime and the packages
   place goes through `focusDestination(node, cause)`, which says whether it is a route
   or a return, and Leaf's `Html.Host` runs Effect UI's `HtmlCommand.focus` through it
   as a `move` (readings/effect-root.ts). A plain `focus()` that is a return would reach
   every reader as the user's move, so the lint (`js-placement`) refuses one elsewhere.
   Rejected: wrappers around a placement (`returningFocus`, `placeChrome`), which a
   caller can forget, and its return then reaches the readers as a move.

   A hold (`holdFocus`, `holdCurrentLocation`, `handBack`'s retry) reads `placements`: has
   focus been put anywhere since, by the user or by an owner, other than by a hold's
   own restore or a closing layer's hand-back. Its question is whether the place it
   holds is still the user's, and the user typing, pressing or scrolling in that place
   is them working there: a hold that inputs voided would drop the user from the box
   they are typing in whenever a render replaced it. Rejected: merging the placement
   count and `inputCount` into one, which would void a hold on every keystroke. */
import { Atom } from "/vendor/effect-ui.js";
import {
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
  type AtomRead,
} from "../base/state-atom.js";
import {
  PAGE_PAINT_ATTRIBUTE,
  RUNTIME_PROJECTED_ATTRIBUTE,
} from "../base/page-paint.js";
import { keeps } from "../lib/keeps.js";
import { composingKey } from "../lib/keys.js";
import { MODIFIER_KEYS, TAB_STOP, TEXT_FIELD } from "./control-selectors.js";
import { coarsePointer, eventSource, pointerAt } from "../base/pointer.js";
import {
  eachRenderedElement,
  hostIn,
  isElement,
  isHTML,
  isNativeLayer,
  renderedParent,
  renderedUnder,
} from "../lib/shadow-tree.js";
import type { Caret } from "../base/held-place.js";
import { onPress, pressHeld, pressing, startPressTracking } from "./press.js";
import { handsBusy } from "./user-inputs.js";
import { userScrolls } from "../lib/scroll-range.js";
import {
  activeIn,
  blurFocused,
  boxless,
  canPlaceFocus,
  deepFocus,
  drawn,
  focusElement,
  focusRoot,
  hasNativeFocus,
  holdsCaret,
  landedOn,
  nativeFocusTarget,
  placeable,
  syncKeyboardFocus,
  typesText,
  type FocusDestination,
} from "./focus-targets.js";

export type PlacementCause = "move" | "step" | "return" | "press";
export type CurrentLocationCause = PlacementCause | "drop";
type LocationReader = (
  node: Element | null,
  cause: CurrentLocationCause,
  left: Element | null,
) => unknown;
type LabelPress = { held: Element; pointerId: number; label: HTMLLabelElement };
type PressedPath = WeakRef<EventTarget>[];

// Put the user on an element, saying what moved them there. Every focus the runtime and
// the packages place goes through here (the lint `js-placement` refuses a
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
const CAUSES = new Set(["move", "step", "return", "press"]);
/** @returns where focus landed */
export function focusDestination(
  destination: FocusDestination,
  cause: "move" | "step" | "return" | "press",
  {
    caret = null,
    visible = false,
    ...unknown
  }: { caret?: Caret | null; visible?: boolean } = {},
): Element | null {
  if (!CAUSES.has(cause)) throw new TypeError(`focusDestination: no cause ${cause}`);
  const unexpected = Object.keys(unknown);
  if (unexpected.length)
    throw new TypeError(`focusDestination: unknown options ${unexpected.join(", ")}`);
  if (!canPlaceFocus()) return null;
  const element = focusElement(destination);
  // A placement is a newer word from its start, before any `focusin` says where it
  // landed: the node it leaves blurs first, and a listener that hears the blur, as a
  // draw's does, may run a hold's restore, which then gives way to the placement under
  // way rather than taking the user back and ending it. A placement on the node already
  // holding focus fires no `focusin`, yet it is the same word: a closer handing the user
  // back to an opener the platform already returned them to has decided. A placement
  // that lands nowhere said nothing, so its count is withdrawn: a closer trying its next
  // destination (`handBack`) and a hold still waiting go on as before it.
  const counts = !restoring;
  if (counts) placements += 1;
  const landed = placed(cause, () => {
    if (!isElement(destination) && drawn(element)) destination.settle();
    return placeOn(element, visible);
  });
  if (counts && !landed) placements -= 1;
  if (caret && holdsCaret(element)) element.setSelectionRange(...caret);
  return landed;
}

// Focus on `node`, with a stop lent where it is no control of its own. An element laid
// out `display: contents` draws no box, and no engine focuses one unless it hands focus
// on, as a host delegating its focus does, so the user stands on the first thing it
// draws that takes them: where its content starts, past anything hidden or disabled.
//
// Whether the node shows its focus follows the input that led here. Left to guess,
// the platform carries over the visibility of the focus being left, so a keyboard
// route after a press would land unseen in Firefox, as an anchored comment box return does, and a
// press after a key would land ringed, as on the first reaction of a list a click
// opens. A field that takes typing shows its focus however the user arrived, as the
// platform's own rule has it. A press-led placement asks for unseen focus only where
// the focus being left shows its ring: an explicit `focusVisible: false` holds through
// later keys in both engines, so asking for it where the platform's guess is already
// unseen would keep a key the user presses next from ringing the node, as Chromium's
// own rule rings it. A press in the document before this one (`resumePress`) is one the
// platform's guess doesn't know.
function placeOn(node: Element, showFocus = false): Element | null {
  const visible =
    showFocus || !pressLed() || typesText(node)
      ? true
      : pressedPath?.length === 0 || deepFocus()?.matches(":focus-visible")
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
  if (boxless(node))
    eachRenderedElement(node, (child) => {
      if (!landed && placeable(child) && hasNativeFocus(child))
        landed = placeOn(child, showFocus);
    });
  return landed;
}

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

// A stop is lent only to a drawn element that is no control of its own: a control that
// would not take focus is disabled, inert or hidden, and a stop would not change that.
const lendable = (node: Element) => drawn(node) && !node.matches(TAB_STOP);

// The elements wearing a `-1` stop lent for an arrival, and the elements wearing a `0`
// stop claimed by a control beside non-focusable content (`media.js`; a code block's
// view draws its own, readings/block-anchors.js).
// Neither is part of what the author wrote.
// Each lent stop maps to the lend that holds it, so a lend taken over leaves it be.
const lent = new WeakMap<Element, object>();
const claimedStops = new WeakSet<Element>();
const LENT_STOP = PAGE_PAINT_ATTRIBUTE.lentReachStop;
const { tabIndex: TAB_INDEX } = RUNTIME_PROJECTED_ATTRIBUTE;
// Whether the only stop `el` wears is the `-1` a lend gave it.
const lentHere = (el: Element) => lent.has(el) && el.getAttribute(TAB_INDEX) === "-1";

export function claimReachStop(el: Element) {
  if (claimedStops.has(el)) return;
  if (!lent.has(el) && el.getAttribute(TAB_INDEX) !== null) return;
  claimedStops.add(el);
  keeps(el, LENT_STOP, "");
  keeps(el, TAB_INDEX, 0);
}

export function releaseReachStop(el: Element) {
  if (!claimedStops.delete(el)) return;
  keeps(el, LENT_STOP, null);
  if (el.getAttribute(TAB_INDEX) === "0")
    keeps(el, TAB_INDEX, lent.has(el) ? -1 : null);
}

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
  if (destination.hasAttribute(TAB_INDEX)) return;
  const settle = lend(destination);
  nativeFocusTarget(destination).focus(options);
  settle();
}
// Lend `destination` a `-1` stop, taken back when the user moves off it, and return what
// takes it back once whatever should focus it has run without focusing it.
function lend(destination: Element) {
  // Only the `-1` lent here is taken back: a code block or zoomable image may have
  // claimed `0` meanwhile (`claimReachStop`), which is that claim's to take back.
  // Taking `-1` back while the element is still focused makes it unfocusable under the
  // user, and the browser drops them to the body.
  const claim = {};
  const giveBack = () => {
    lent.delete(destination);
    if (destination.getAttribute(TAB_INDEX) === "-1")
      destination.removeAttribute(TAB_INDEX);
  };
  // A blur that the same script undoes, as when a change removes the node the user was
  // on inside the element and a hold returns them to it, leaves the stop in place
  // rather than taking it back and lending it again.
  const leave = () =>
    queueMicrotask(() => {
      if (lent.get(destination) !== claim) return;
      if (landedOn(destination)) whenLeft(destination, leave);
      else giveBack();
    });
  let watching = false;
  const landed = () => {
    watching = true;
    whenLeft(destination, leave);
  };
  // A stop an earlier lend still holds passes to this one as it stands, as when a press
  // begins on the box the press before it lent to and focus never reached.
  const held = lentHere(destination);
  lent.set(destination, claim);
  if (!held) destination.setAttribute(TAB_INDEX, "-1");
  destination.addEventListener("focus", landed, { once: true });
  // A box already focused, as one Tab reached with no stop of its own, takes the stop
  // with no `focus` event, and so does one focus reaches while the page lacks system
  // focus, so the lend watches from when it settles on the element.
  return () => {
    destination.removeEventListener("focus", landed);
    if (lent.get(destination) !== claim) return;
    if (!landedOn(destination)) giveBack();
    else if (!watching) landed();
  };
}

// A press on a label can blur the element the user was on to the body, or let a
// containing thread take focus, before the platform focuses the label's control at its
// click. Those in-between nodes are no new current location: until the press lands, the user
// remains on the previously focused element, for every reader of where they are, every hold
// and every key. The press leaves DOM focus alone and keeps the platform's default, so a
// drag still selects a label's words.
//
// It lands at the label's click, whose default focuses the control, which a tap delivers
// after its release, or at a release off the label, which no click on it follows, or at
// a native menu, which swallows the release. A cancel, the window losing focus, a key
// (which puts the user back on the held element) and a runtime placement each end it
// too. A second contact meanwhile is no part of it. Focus that reaches the label's
// control lands it there, as the platform does at once for a press on a range a
// label holds and at the click for one on a checkbox (where it focuses one at all).
let labelPress: LabelPress | null = null;
export const heldByLabel = () =>
  labelPress?.held.isConnected ? labelPress.held : null;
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
  locationMoved();
  setTimeout(() => {
    if (labelPress) return;
    const at = deepFocus();
    if (at && at !== document.body) return reconcile(null, pressedPath);
    if (!drawn(published?.node.deref())) return;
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
// The answer is Leaf's reading of the browser's focus events, where a move has ended, so
// no view sees the body in the middle of one. So it is state, `standing`, which this
// module writes (`locationMoved`) at each change to what the answer reads, and a
// reading that follows where the user is through `get` and a one-shot query through
// `readAtom` both read it. They agree, and since writing the answer already standing
// tells nobody, a press that leaves the user where they were reruns none of the
// readings of focus, which grow with the page. The changes it makes: a reading it
// publishes, a press's `pointerdown` with any label press it starts, a press's release,
// a label press landing or ended by a key, and a tab panel's press passing on. A change
// it doesn't make it writes where the browser tells of it, once the script that made
// the change ends: a focus move to nowhere at the microtask after its `blur`
// (`blurred`), and a change to the tree that takes the answer's node out of the
// document at the change's record (`treeChanged`). So a read
// in the script that took the node out still finds it, and a draw that takes the
// user's node away and lands them on another tells no reader they were nowhere
// between. A script that blurs a node and reads focus at once still finds the user on
// it; the reading moves a microtask later.
//
// The browser's focus can move while the answer stays put: a label press, and a press
// on what a tab panel holds, stand the user on a node the browser's focus has left or
// not yet reached. So a write that leaves the answer where it stood moves `focusRead`
// instead, which the reading of whether the browser shows focus on the user's node
// follows (`shown`). The `focusin` of a node a label press passes through writes the
// answer again for that reading.
const standing = createStateAtom<Element | null>(deepFocus());
const focusRead = invalidation();
function locationMoved() {
  tell(() => {
    if (!standing.set(heldByLabel() ?? standingFor(deepFocus()))) invalidate(focusRead);
  });
}
export const focused = (get: AtomRead, tree: Node | null = null) => {
  const at = get(standing.atom);
  return tree ? hostIn(at, tree) : at;
};

// Whether the user's focus is lost: on the body, or on a node no longer drawn.
export const focusLost = (get: AtomRead) => {
  const at = focused(get);
  return !at || at === document.body || !drawn(at);
};

// Whether the user is in `scope`, across every shadow tree between them.
export const currentLocationIn = (get: AtomRead, scope: Node | null) => {
  const at = focused(get);
  return Boolean(at) && at !== document.body && renderedUnder(at, scope);
};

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

export const getPlacements = () => placements;
export const getLastLocation = () => lastLocation?.deref() ?? null;
export const withRestoring = <T>(landing: () => T): T => {
  const was = restoring;
  restoring = true;
  try {
    return landing();
  } finally {
    restoring = was;
  }
};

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
// The readers hear a move once the script that made it has ended, at the microtask
// checkpoint after it, and hear only that script's last move, told against where they
// last heard the user. So focus a script passes through on its way elsewhere, as a
// let-go's on the block where Tab will start, reaches no reader, and a reader that
// keeps state from where the user stands needs no wait of its own. A reading through
// `get` moves at once, inside the `focus()` that moved them, so code that focuses and
// then reads `focused` in the same script finds where it put them. A reader that moves
// them itself makes a newer move, which the readers hear next, so none hears the two
// out of order.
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
// The node the readers last heard, and what moved the user there (`steppedOnto`).
let published: { node: WeakRef<Element>; cause: PlacementCause } | null = null;
let departed = false;
let readings = 0;
// Whether the readers last heard the user is on `node`, nowhere included, and the user
// hasn't left it since. After a drop, or a leaving that names an arrival, `published`
// still names the node the next reading is told against, and that reading is news even
// where it names the same node, as the user going back into a frame a change hid is.
const stillPublished = (node: Element | null) =>
  !departed && node === (published?.node.deref() ?? null);
/** Whether a Tab or Shift+Tab, or a placement standing in for one (`step`), put the user
 * on `node`: what a keyboard points with, where every other arrival is a command's
 * landing or a layer handing the user back. A move onto it the readers have yet to hear
 * is answered once they hear it. */
export function steppedOnto(node: Element): Promise<boolean> {
  if (deepFocus() !== node || stillPublished(node))
    return Promise.resolve(published?.cause === "step" && stillPublished(node));
  return new Promise((resolve) => {
    const stop = onCurrentLocation((at, cause) => {
      stop();
      resolve(at === node && cause === "step");
    });
  });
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
/** Take the user's latest input as a press in the document this one replaced. */
export const resumePress = () => setPressedPath([]);
// Whether that latest input was a press, as state a reading follows (`shownFocus`). A
// reading told against the input that began it, inside `reconcile`, asks `pressLed`
// instead; this follows the inputs alone. Its turn can change where the user's focus
// shows with focus staying put, so a painter of focus hears it (`onPressTurn`).
const pressLedState = createStateAtom(false);
/** Whether the user's latest input was a finger's press. */
export const fingerLed = (get: AtomRead) =>
  get(pressLedState.atom) && coarsePointer.matches;
const pressTurnReaders = new Set<() => unknown>();
export const onPressTurn = (read: () => unknown) => {
  pressTurnReaders.add(read);
  return () => pressTurnReaders.delete(read);
};
function setPressedPath(path: PressedPath | null) {
  pressedPath = path;
  if (pressLedState.set(path !== null)) for (const read of pressTurnReaders) tell(read);
}
// The Tab the user is pressing, from its keydown until the task that moves them ends.
let stepping: KeyboardEvent | null = null;

// Focus coming out of a dialog or popover that no longer stands is that layer handing it
// back as it closes, whether the platform or the layer's owner moves it. A nonmodal
// dialog closing hands focus back too, so a dialog stands while it is `open`, modal or
// not, and a popover while it is a native layer. A closed layer is hidden, or still
// fading out of the top layer (`overlay`). A closed popover the page draws in flow, as
// a list drawn as a rail in a wide box and opened as a drawer in a thin one, is no
// layer there, and Tab out of it is a step.
const leftClosedLayer = (left: unknown) => {
  const layer = isElement(left) ? left.closest("dialog, [popover]") : null;
  return (
    layer !== null &&
    !((isHTML(layer, "dialog") && layer.open) || isNativeLayer(layer)) &&
    (!drawn(layer) || getComputedStyle(layer).getPropertyValue("overlay") === "auto")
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
// comment box does as it stands down (annotations/composing/box-acts.js), so the pass runs first of
// them. Until then every reading of where the user is, holds included, reads where the
// press will land, and no reader hears the panel. A tap focuses at its click, after its
// release, and lands a task later, since Chromium drops the tap's caret when focus moves
// while it focuses. A placement or a key that moves the user during the press takes over
// from it.
// Rejected: keeping the panel as where the user is. A panel holds most of a page that
// has one, so a press almost anywhere made `c` comment on the whole panel, with no ring
// to show it.
const TAB_PANEL = "[role='tabpanel']";
// Whether a placement or a key moved the user during the press under way.
let takenOver = false;
// The panel a tap focused, until it lands a task later.
let passing: Element | null = null;
/** What a press focuses, the nearest around what it lands on. */
export const PRESS_FOCUSES = `${TAB_STOP}, [tabindex], iframe`;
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
// Whether `at` is a tab panel around what a press with `path` pressed, with nothing
// since moving the user.
const pressedPanelPath = (
  at: Element | null,
  path: EventTarget[] | null | undefined,
): at is Element =>
  at !== null &&
  path != null &&
  !takenOver &&
  at.matches(TAB_PANEL) &&
  path.includes(at);
function passPanel(panel: Element) {
  if (passing === panel) passing = null;
  try {
    if (!labelPress && deepFocus() === panel) {
      // WebKit drops the caret with the focus of the box around it.
      const selection = getSelection();
      const caret = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const up = landing(panel);
      if (up) focusDestination(up, "press");
      else blurFocused();
      if (caret && !selection?.rangeCount) selection?.addRange(caret);
    }
  } finally {
    locationMoved();
  }
}
// The node standing for focus on `at`: where a press on a tab panel's contents will land.
export const standingFor = (at: Element | null) => {
  const activePress = pressing();
  return at === null
    ? null
    : at === passing ||
        (!activePress?.released && pressedPanelPath(at, activePress?.path))
      ? (landing(at) ?? document.body)
      : at;
};

// A primary press focuses the innermost box the user can scroll around what it pressed,
// so the keys that scroll and the commands that act on where the user is take the box
// they pressed in: a diff's code, a pane's body, an overflowing paragraph. Chromium and
// Firefox make such a box a keyboard stop of its own, but a press focuses only an
// element with a `tabindex` or a control, and so lands on a farther box around it, or on
// nothing, leaving Space, PageDown and the arrows to scroll that farther box. The press
// lends the box a `-1` stop for its length, so the platform's own press focus lands
// there, caret and drag selection kept, and the stop goes when the user moves off it.
// A press on a control, or on anything inside one that a press focuses, leaves the
// platform's focus alone, as does a press on a box that holds nothing out of sight,
// which has nothing for those keys to scroll.
// Rejected: lending every overflowing box a standing `0` stop, which keyboard reach no
// longer needs, and which left `tabindex` on the author's boxes whenever they overflowed.
function pressedScroller(event: PointerEvent, path: EventTarget[]) {
  if (event.button !== 0) return null;
  for (const at of path) {
    // A shadow root in the path stands between a widget's or formula's content and
    // its host, which may sit in the box the user pressed in.
    if (!isElement(at)) continue;
    if (at === document.body || at === document.documentElement) return null;
    // A stop an earlier lend still holds is no stop of the author's, so a press on a
    // box wearing one lends it again, taking that stop over.
    if (at.matches(PRESS_FOCUSES)) return lentHere(at) && userScrolls(at) ? at : null;
    if (hasNativeFocus(at) && userScrolls(at)) return at;
  }
  return null;
}
onPress((event, path) => {
  const box = pressedScroller(event, path);
  if (!box) return null;
  const settle = lend(box);
  // Over at the task after the press's click, when a tap has had its focus, or as the
  // next press begins, whose own lend runs before this microtask and takes over a stop
  // on the same box rather than lending it again in the script that took it back.
  return () => () => queueMicrotask(settle);
});

// Entering a component subscribes this owner to its subsequent internal moves.
// Those moves do not reach the document; guessing them at the next input would
// make their cause depend on the old node's later ancestry and lifetime.
function watchCurrentLocationAround(node: Element | null) {
  for (let at = node; at; at = renderedParent(at)) {
    const root = at.getRootNode();
    if (focusRoot(root)) watchCurrentLocationIn(root);
  }
}

// Where the user is, where it shows their keyboard focus, or none: the element they are
// on while it is in a focus state the stylesheet rings (element-marks.css, "Tier 1").
// That is `:focus-visible`, or, for Leaf's text field, its own `:focus`: a field shows
// its focus however the user arrived, as the platform's own fields do, and the field's
// closed root exposes only its host, which never matches `:focus-visible`
// (annotations/composing/text-field.js). A frame's host never matches `:focus-visible`
// either, so a frame shows its focus unless a press put the user there or is their
// latest input in it (`inputInFrame`), as a live sample rings its frame. It is a reading
// of where the user is, of the browser's focus each time this module reads it
// (`focusRead`), and of whether their latest input was a press (`pressLedState`), so a
// widget follows it through `get`, and a frame's owner asks it what no focus
// pseudo-class says of a frame. A painter of the page's focus reads it once
// (`visibleFocus`) in the frame a move or a turn of the input asks for
// (`onCurrentLocation`, `onPressTurn`). Across a label press the browser's focus leaves
// the node the user stands on, so no ring shows there until the press lands.
const shown = Atom.make((get) => {
  get(focusRead);
  const node = focused(get);
  const pressed = get(pressLedState.atom);
  return node &&
    node !== document.body &&
    node !== document.documentElement &&
    (node.matches(":focus-visible") ||
      node.matches(`${TEXT_FIELD}:focus`) ||
      (isHTML(node, "iframe") && !pressed))
    ? node
    : null;
});
export const shownFocus = (get: AtomRead) => get(shown);
export const visibleFocus = () => shownFocus(readAtom);

// Run `notify`, which tells readers what moved: the subscribers of an atom written here,
// such as `standing`, or a reader `onCurrentLocation` names. What a reader places is
// its own act: it names its own cause, and it is a newer word to a hold even inside a
// hold's restore. Each reader answers alone: one that throws is reported, and the other
// readers and this module's own work go on.
function tell(notify: () => unknown) {
  const was = { placing, restoring };
  [placing, restoring] = [null, false];
  try {
    notify();
  } catch (error) {
    reportError(error);
  } finally {
    placing = was.placing;
    restoring = was.restoring;
  }
}

function publish(node: Element | null, cause: CurrentLocationCause) {
  const activePress = pressing();
  if (activePress && cause === "press" && !takenOver && node?.matches(TAB_PANEL)) {
    if (activePress.released) {
      passing = node;
      setTimeout(() => passPanel(node));
    }
    return locationMoved();
  }
  if (node && activePress && !activePress.released) takenOver = true;
  watchCurrentLocationAround(node);
  // Each reading updates whether keyboard input reaches the document. Where a reader of
  // that update moves the user, it starts a newer reading, and this one gives way to it.
  const reading = ++readings;
  tell(syncKeyboardFocus);
  if (readings !== reading) return;
  if (stillPublished(node)) return locationMoved();
  departed = false;
  // A drop leaves the place where readers last heard the user was, so the next
  // reading, the owner putting them back there included, is told against it.
  if (cause === "drop") departed = true;
  else published = node && { node: new WeakRef(node), cause };
  // A reading through `get` hears at once, and the readers once the script ends.
  if (!owed) queueMicrotask(tellReaders);
  owed = { node, cause, inputs: placeInputs };
  locationMoved();
}

// The move the readers have yet to hear (`onCurrentLocation`), and the node they last
// heard, which a drop leaves standing.
let owed: { node: Element | null; cause: CurrentLocationCause; inputs: number } | null =
  null;
let told: WeakRef<Element> | null = null;
function tellReaders() {
  const move = owed;
  owed = null;
  if (!move) return;
  const { node, cause } = move;
  const left = told?.deref() ?? null;
  if (cause !== "drop") told = node && new WeakRef(node);
  if (node && move.inputs === placeInputs) namePlace("focus");
  for (const read of readers) {
    // A reader that moved the user said a newer word, which the readers hear next.
    if (owed) return;
    tell(() => read(node, cause, left));
  }
}

// A landing at the reading (`landAtReading`) puts the user at nothing: each of its
// readers hears `at`, where the user reads, or nothing where the landing threw before
// it landed, then every reading of where the user is moves, as a move, to where the
// landing left them, which is nowhere unless it threw before letting go. A landing
// reader that throws is reported, as any reader is.
export function publishReadingLanding(
  readers: Iterable<(at: Element) => unknown>,
  at: Element | null,
) {
  placements += 1;
  lastLocation = null;
  if (at) for (const read of readers) tell(() => read(at));
  const left = deepFocus();
  publish(left === document.body ? null : left, "move");
}

// One move fires once at the document and again at each stage it crosses into.
const read = new WeakSet<Event>();
function readFocusEvent(event: Event) {
  if (!("relatedTarget" in event)) return;
  if (read.has(event)) return;
  read.add(event);
  // A node briefly focused during a label press is not a new current location, so the
  // reading keeps the user on the held node; a runtime placement during the press ends
  // it, as does focus reaching the label's control, where the press lands.
  if (heldByLabel()) {
    if (placing === null && deepFocus() !== labelPress?.label.control)
      return locationMoved();
    finishLabelPress();
  }
  if (!restoring && !(placing === null && leftClosedLayer(event.relatedTarget)))
    placements += 1;
  const at = deepFocus();
  lastLocation = at && new WeakRef(at);
  publish(at, cause(at, event.relatedTarget));
}

// A shadow root reads the moves inside it, which reach the document as no event.
// Subscribe on captured focus, before a component's handler forwards first entry
// within its root and suppresses the original focusin. Stages can subscribe earlier;
// a retained move without an event subscribes at the change that made it (`treeChanged`).
function enter(event: Event) {
  if (read.has(event)) return;
  read.add(event);
  watchCurrentLocationAround(deepFocus());
}
// A move to nowhere, or to the body, has ended by its `blur`, the move's first event:
// nothing but the body's own focus follows it. So its blur moves every reading of where
// the user is once the script that blurred ends. On the user's own move that is the
// microtask checkpoint after this capturing listener, before the left node's own
// listeners. Chromium also blurs a node a script removes, as a draw replacing the node
// the user is on does, and the script may land them on another before it ends; then no
// reader hears them nowhere, as in the engines that blur nothing there (`treeChanged`).
// The editor sessions wait out such a blur the same way (records/editor-sessions.js).
// A move to another node ends at the arrival's `focusin`, which moves the readings then. Until it, a reading still
// finds the user on the node they left, as every reading through `get` does: a view
// told mid-move that focus left it or reached it redraws while the browser is still
// moving focus, and can take the arrival from under the move. The readers hear of a
// leaving for nowhere only a task later (`readDeparture`).
function blurred(event: Event) {
  const to = (event as FocusEvent).relatedTarget;
  if (to === null || to === document.body) queueMicrotask(locationMoved);
}
// It reads its tree's changes too: a change that removes the node the user is on fires
// `focusout` in Chromium alone, and none in Firefox or WebKit, so the record of the
// change says they left it. Where it took the node the readings stand on, a label
// press's held node included, it moves them at once, though the readers hear of the
// departure only a task later, as after any `focusout`. The same record, and a slot's
// change, may have moved the node the user is on into a shadow tree, which then joins
// those read (`watchCurrentLocationAround`), since a move inside it fires nothing here.
const watched = new WeakSet<Node>();
export function watchCurrentLocationIn(root: Node) {
  if (watched.has(root)) return;
  watched.add(root);
  root.addEventListener("focus", enter, true);
  root.addEventListener("blur", blurred, true);
  root.addEventListener("focusin", readFocusEvent, true);
  root.addEventListener("focusout", departing, true);
  new MutationObserver(treeChanged).observe(root, { childList: true, subtree: true });
  root.addEventListener("slotchange", watchFocusedTree);
}
const watchFocusedTree = () => watchCurrentLocationAround(deepFocus());
function treeChanged() {
  const at = published?.node.deref();
  if (at && !at.isConnected && stillPublished(at)) readDeparture(at);
  if (standing.peek()?.isConnected === false) locationMoved();
  watchFocusedTree();
}
watchCurrentLocationIn(document);
watchCurrentLocationAround(deepFocus());
// Focus the document took before this module loaded, as `autofocus` gives it, fired no
// event it heard, so the readings start from it.
{
  const at = deepFocus();
  if (at && at !== document.body) {
    published = { node: new WeakRef(at), cause: "move" };
    told = new WeakRef(at);
    lastLocation = new WeakRef(at);
  }
}

// Leaving for nowhere from a node still drawn is the user's own move, and so a
// placement: body holds no stop, so a press on the page's words takes focus off the
// control and puts it nowhere with no `focusin` to count, and a hold still waiting
// would pull the user back from the words they chose. It is not a drop either, so the
// node is forgotten as where they were: a later change removing it drops nobody. A node
// a change hid or replaced is not drawn once it blurs, which leaves it the dropped place
// above rather than a move, and a window losing focus leaves the document's focus where
// it was. A hold's restore that leaves the user nowhere, as one does whose arrival goes
// from under it, is no newer word either: it drops them, and every hold keeps its place.
// Each watched root hears it, since a move inside one shadow tree reaches no node
// outside the tree, a failed one included.
function departing(event: Event) {
  if (read.has(event)) return;
  read.add(event);
  // A component can forward entry and leave nobody focused, without a focusin.
  // The related target names an intended arrival; read where focus ended below.
  if ((event as FocusEvent).relatedTarget !== null) departed = true;
  const left = eventSource(event);
  if (isElement(left)) readDeparture(left);
}
function readDeparture(left: Element) {
  lastLocation = new WeakRef(left);
  const restore = restoring;
  const departure = readings;
  // Native pointer focus can checkpoint microtasks between departure and arrival.
  // Read after that task, when an intended arrival has either completed or failed.
  setTimeout(() => {
    if (readings !== departure) return;
    const at = deepFocus();
    if (at !== null && at !== document.body) return;
    if (heldByLabel()) return;
    if (restore || !drawn(left)) return publish(null, "drop");
    // A borrowed body stop leaving for nowhere is the release itself, not
    // another placement after the caller began waiting for its return.
    if (left !== document.body) placements += 1;
    if (lastLocation?.deref() === left) lastLocation = null;
    publish(null, cause(null));
  });
}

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
  if (stillPublished(at) || (!at && published?.node.deref()?.localName !== "iframe"))
    return;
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

// Focus entering a frame reaches this document only as the window's `blur`, and Firefox
// updates `activeElement` to the frame after `blur` dispatches, so the reading waits a
// task. Focus that neither a Tab nor a placement here was moving went in by a press in the
// frame. What the user does inside it later is told only by a live sample, whose owner
// reports each in-frame input by its event `type` here (`pressLed`).
export function inputInFrame(frame: HTMLIFrameElement, type: string) {
  if (deepFocus() !== frame) return;
  if (type === "keydown") setPressedPath(null);
  else if (type === "pointerdown" || type === "touchstart")
    setPressedPath([new WeakRef(frame)]);
  if (!stillPublished(frame)) reconcile(null, pressedPath);
}

window.addEventListener("blur", () => {
  const movedHere = stepping !== null || placing !== null;
  setTimeout(() => {
    const frame = deepFocus();
    if (!isHTML(frame, "iframe")) return;
    if (movedHere) reconcile(null, null);
    else inputInFrame(frame, "pointerdown");
  });
});

addEventListener(
  "click",
  () => {
    const pressed = pressedPath;
    setTimeout(() => reconcile(null, pressed));
  },
  { capture: true, passive: true },
);

// Which input last named a place to keep in a reflow: a pointer moving, pressing or
// wheeling over an item, or the keyboard, whose arrivals name the item focus is on. A
// key pressed with nothing focused, or at focus the user has scrolled away from
// (readings/user-place.js, `focusPlace`), names nothing, so the column the pointer last named
// stays the reader's for the command it runs and the let-go it starts with
// (readings/reading-place.js, `readingBlock`). It chooses which visible item holds a reflow, and
// supersedes no delayed move.
let placeInput = "focus";
// How many inputs have named a place, so an arrival names the place only where no
// input followed it.
let placeInputs = 0;
const namePlace = (input: "focus" | "pointer") => {
  placeInput = input;
  if (input === "focus") focusNamed();
  placeInputs += 1;
};
// The rule for whether focus is where the user is, and what hears focus name the place.
let focusIsPlace: () => unknown = () => true;
let focusNamed: () => void = () => {};
export const declareFocusPlace = (
  read: typeof focusIsPlace,
  named: typeof focusNamed,
) => {
  focusIsPlace = read;
  focusNamed = named;
};
for (const type of ["pointerdown", "wheel"])
  addEventListener(type, () => namePlace("pointer"), {
    capture: true,
    passive: true,
  });
// WebKit also sends a move at the point where the pointer already stands when a scroll or
// a layout passes under it, Leaf's own restore of a place included. The window hears a
// move before the document, where `pointerAt` takes its position.
addEventListener(
  "pointermove",
  ({ clientX, clientY }) => {
    const { x, y } = pointerAt();
    if (clientX !== x || clientY !== y) namePlace("pointer");
  },
  { capture: true, passive: true },
);
// A repeated click can choose the focused destination without moving focus.
addEventListener(
  "click",
  (event) => {
    if (event.isTrusted && event.button === 0)
      namePlace(focused(readAtom)?.contains(eventSource(event)) ? "focus" : "pointer");
  },
  { capture: true, passive: true },
);
// An arrival the readers have yet to hear names the item focus is on already, so a
// reflow in the script that moved focus keeps it, and focus a script passed through
// on its way to nowhere names nothing once the script ends.
export const recentPlaceInput = () =>
  owed?.node && owed.inputs === placeInputs ? "focus" : placeInput;

function startLabelPress(event: PointerEvent, path: EventTarget[]) {
  if (event.button !== 0 || labelPress) return;
  const label = path.find(
    (node): node is HTMLLabelElement => isHTML(node, "label") && node.control !== null,
  );
  const held = label && deepFocus();
  if (!label || !held || held === document.body) return;
  labelPress = { held, pointerId: event.pointerId, label };
}
startPressTracking({
  // A press moves the reading once this module has read its `pointerdown`, including
  // any label press it starts, and before any reader of the press asks where the user
  // is: moved before the label press, it would tell them of the body for a moment when
  // the user presses a label in the tab panel they are on. Its release moves the
  // reading again, in `passPanel` where the press passes a tab panel on.
  onBegin(event, path) {
    takenOver = false;
    startLabelPress(event, path);
    locationMoved();
    return () => {
      const at = deepFocus();
      if (pressedPanelPath(at, path)) passPanel(at);
      else locationMoved();
    };
  },
  onPointerEnd(event, type) {
    if (
      event.pointerId === labelPress?.pointerId &&
      (type === "pointercancel" || !event.composedPath().includes(labelPress.label))
    )
      landLabelPress();
  },
  onCancel: landLabelPress,
});

addEventListener("click", landLabelPress, { capture: true, passive: true });

// A key ends a label press, since it changes the input the user works with: they go back
// on the element the press held them on, before the key is heard and its default runs.
addEventListener(
  "keydown",
  (event) => {
    const at = deepFocus();
    // A field the user types in is theirs whatever it takes to see it, and a keystroke
    // pays for no read of the page's geometry. Tab types nothing, so it lets go of a
    // field the user can't see (panel/page-keys/controller.js) and names nothing.
    const types = typesText(at) && event.key !== "Tab";
    if (at !== document.body && (types || focusIsPlace())) namePlace("focus");
    const recovering = labelPress;
    if (!recovering || composingKey(event) || MODIFIER_KEYS.includes(event.key)) return;
    // The return to the held element lands the press, as any placement during the press
    // does (`readFocusEvent`). So the reading goes straight from the held element to
    // where the key leaves the user, and never shows the body, where the press left focus.
    const { held } = recovering;
    const returning = at !== held && held.isConnected;
    if (returning) focusDestination(held, "return");
    if (finishLabelPress()) locationMoved();
  },
  true,
);

for (const type of ["keydown", "pointerdown", "wheel", "touchstart"])
  addEventListener(
    type,
    (event) => {
      if (type === "pointerdown")
        setPressedPath(event.composedPath().map((node) => new WeakRef(node)));
      else if (type === "keydown") setPressedPath(null);
      stepping = null;
      if (type === "keydown" || type === "pointerdown") {
        const step = event instanceof KeyboardEvent && sequential(event) ? event : null;
        const pressed = pressedPath;
        stepping = step;
        setTimeout(() => {
          if (step && stepping === step) stepping = null;
          reconcile(step, pressed);
        });
      }
      const at = deepFocus();
      if ((at && at !== document.body) || heldByLabel()) return;
      lastLocation = null;
      publish(null, cause(null));
    },
    { capture: true, passive: true },
  );

// Whether the user is in the middle of something a reload would cut short, read through
// `get`: typing, where they are taking printed keys as text (dom/focus-targets.js,
// `typesText`), pressing, or only just done with a move that the next press or key
// often follows (dom/user-inputs.js, `handsBusy`). A forced reload, and a revision that
// replaces the document, wait while it holds (transport/server-client.js,
// features/version.js). A press on a control outside the field takes focus as it goes
// down, and clicks only at its release. An IME composition needs no reading of its own:
// it runs only in the editor that holds focus, and Chromium and Firefox both end it as
// focus leaves.
export const midUse = (get: AtomRead) =>
  typesText(focused(get)) || pressHeld(get) || handsBusy(get);
