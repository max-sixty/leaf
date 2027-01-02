/* Letting go of what the user holds (`blurToReading`), landing them where they read
   (`landAtReading`), and handing them back as a layer closes (`returnFocus`,
   `closeNativeLayer`, `dismissPopovers`) or as they leave Leaf's chrome (`leaveChrome`).

   A layer waiting one frame for its return target releases a hidden focused control
   immediately; a newer input owns the page and cancels that pending return. */
import { nextRender } from "../lib/frame-pass.js";
import {
  isNativeLayer,
  closestAcross,
  nativeLayerHolding,
  nativeLayerKind,
  renderedParent,
  renderedUnder,
} from "../shared/shadow-tree.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { inSample } from "../base/sample-port.js";
import { inChrome } from "../base/ui-marks.js";
import {
  canPlaceFocus,
  deepFocus,
  drawn,
  focusElement,
  nativeFocusTarget,
  placeable,
  type FocusDestination,
} from "../dom/focus-targets.js";
import { inputCount } from "../dom/user-inputs.js";
import {
  arriveWhereFocusIs,
  focusDestination,
  focused,
  lastPlace,
  onLocationChange,
} from "../dom/focus.js";
import { landedAt, leaveFocus, letGoOf, releaseFocus } from "../dom/focus-layers.js";
import { clippedPlace, outOfWindow, placeBox } from "../dom/geometry.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { isAuto, isHint, nativeLayers, settle } from "../dom/layer-stack.js";
import { landingPlace } from "./reading-place.js";

// Landing the user in the document, at nothing, with Tab starting from the block read on
// screen beside `from`. One act at both ends of the ladder, and for every step that would
// otherwise leave them on Leaf's own apparatus, because being on an item out on the page
// and being on a panel button are the same state — the user holding something — reached
// from either side of the chrome. What those rungs do not share is the word, and neither
// word is the other's: leaving the chrome names where the user lands, since that is the
// whole of what the rung is for, and letting go of a question names the act, since they
// were on the page all along.
//
// Where they land (reading-place.js, `landingPlace`) is beside what they let go of, while
// they see it, since that is what they were reading, or what they see of the popover or
// modal dialog it scrolled out of sight in. Otherwise it is the block they are reading in
// the page region they last acted in (reading-regions.js, `pageReadingRegion`), which is a
// reading of that region's current scroll rather than a place remembered from before the
// press: a surface closing moves the page under them, and what they can see when it has
// gone is the answer. Only the region is remembered, so no revision, repaint or reflow can
// strand the block. A view that holds nothing to land on, such as a run of figures, gives
// no reading position to go on from, so Tab starts at the top (`releaseFocus`).
//
// Focus and then blur, which is the pair and not either half. The focus moves the
// browser's sequential focus navigation starting point to the block, so the user's next
// Tab carries on from what they are reading rather than from the top of the document,
// which is where `document.body.focus()` puts it. The blur hands Space, PageDown, arrows,
// Home and End back to the page's own scroll box, which a focused block would keep. In a
// popover or modal dialog the block keeps focus, so those keys go on scrolling the layer
// rather than the page behind it.
//
// It is a move, so no hold takes the node they left for a place a change dropped them
// from. A return to a working place lands so where it puts focus nowhere
// (records/history.js, `returnPlace`). Where they `stay` in what they pressed, it is still
// theirs, and Tab starts from it.
export function landAtReading(from: Element | null = null, stay = false) {
  const pressed = stay ? lastPlace().pressed : null;
  const held = focused(readAtom) as HTMLElement | null;
  const block = stay && from && placeable(from) ? from : landingPlace(from);
  // Focus `block` so Tab starts there, then blur it. The readers hear only the script's
  // last move, the user at nothing (dom/focus.js, `onLocationChange`). No platform
  // call sets where Tab starts without a focus: a selection collapsed into the block
  // moves it in Firefox alone, and drops the user's selection there.
  try {
    const landed = block?.isConnected ? focusDestination(block, "move") : null;
    if (nativeLayerHolding(landed)) return;
    if (landed) {
      nativeFocusTarget(landed).blur();
      landedAt(block!);
    } else releaseFocus();
    // A page an open modal holds inert takes no focus, so the landing above moved
    // nothing.
    held?.blur();
  } finally {
    arriveWhereFocusIs(pressed);
  }
}

/** Lands the user beside what they let go of, and tells each `onLetGo` reader what that
 *  was once the landing is done. A closer whose layer stands for a place on the page, as a
 *  thread card stands for its target, names that place as `from`, since the node focused
 *  in the layer is beside nothing. */
export function blurToReading(from: Element | null = focused(readAtom)) {
  landAtReading(from);
  if (from && from !== document.body) letGoOf(from);
}

// Where in a widget that has keys the user was as they went into Leaf's chrome, and where
// that took them, until they are on the page again.
const cameFrom = createStateAtom<{
  at: WeakRef<Element>;
  into: WeakRef<Element>;
} | null>(null);
onLocationChange((node, _cause, left) => {
  if (!node || (left && inChrome(node) && inChrome(left))) return;
  cameFrom.set(
    left && inChrome(node) && closestAcross(left, `[${KEY_SCOPE}]`)
      ? { at: new WeakRef(left), into: new WeakRef(node) }
      : null,
  );
});
/** Where the user goes back to in the widget whose keys they were using before they went
 *  into Leaf's chrome, while the page still shows it, so those keys go on. With `into`,
 *  only where it is what they went straight to. */
export function widgetLeft(get: AtomRead, into: Element | null = null) {
  const from = get(cameFrom.atom);
  const at = from?.at.deref();
  if (!at || (into && !renderedUnder(from?.into.deref() ?? null, into))) return null;
  const shows = !outOfWindow(placeBox(at)) && clippedPlace(at, new Map());
  return shows && placeable(at) ? at : null;
}
/** Hands a user leaving Leaf's chrome back to the widget they came from (`widgetLeft`),
 *  else lands them where they read (`blurToReading`). */
export function leaveChrome(get: AtomRead) {
  const back = widgetLeft(get);
  if (back) returnFocus(back);
  else blurToReading();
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
// was in closed while this one was up — and the user lands where `blurToReading` puts them,
// which is also where a closer that names nothing sends them. A user who acted or moved
// in that frame, or a caller that landed them itself, said the newer word.
export function returnFocus(...destinations: (FocusDestination | null | undefined)[]) {
  const places = destinations.flatMap((place) =>
    place && focusElement(place) !== document.body ? [place] : [],
  );
  // A reader of a landing that moved the user elsewhere said a newer word, and no later
  // destination lands over it.
  const landed = () => {
    const at = lastPlace();
    return places.some(
      (place) =>
        lastPlace() !== at ||
        (placeable(focusElement(place)) && focusDestination(place, "return")),
    );
  };
  if (landed()) return;
  if (!places.some((place) => focusElement(place).isConnected)) {
    blurToReading();
    return;
  }
  // The close has already hidden its focused control. Give the next key the page
  // while a connected return target has one frame to become focusable again.
  if (!drawn(deepFocus())) leaveFocus();
  const at = lastPlace();
  const inputs = inputCount();
  nextRender(() => {
    if (inputCount() === inputs && lastPlace() === at && !landed()) blurToReading();
  });
}

// Closing a native layer hands the user back as the platform does: its return to where
// they stood as it opened, which every reader of where the user is hears as a return
// (dom/focus.js, `onLocationChange`). Inside a live sample that return may take focus to a
// remembered opener, including one in another modal that escapes ancestor inertness,
// from the page around the frame. There the close inerts the sample's document and its
// open modals for as long as the native close runs, which withholds the platform's
// return, and itself hands back a user who was in the layer, without native scrolling.
// Generic disclosure closes have no native return to stop.
export function closeNativeLayer(layer: HTMLElement) {
  // A dialog standing as a popover closes as one.
  const dialog =
    layer instanceof HTMLDialogElement && nativeLayerKind(layer) !== "popover";
  if (dialog ? !layer.open : !isNativeLayer(layer)) return;
  // A hint never held the user, so closing one hands nobody back.
  if (isHint(layer)) return layer.hidePopover();
  const currentLocation = deepFocus();
  const returnTo = nativeLayers().find((entry) => entry.root === layer)?.opener;
  const returnLocally =
    inSample && currentLocation && renderedUnder(currentLocation, layer);
  const inhibited = inSample
    ? [
        document.documentElement,
        ...nativeLayers()
          .filter((entry) => entry.kind === "modal")
          .map((entry) => entry.root),
      ].filter((node) => !node.inert)
    : [];
  for (const node of inhibited) node.inert = true;
  try {
    if (dialog) layer.close();
    else layer.hidePopover();
  } finally {
    for (const node of inhibited) node.inert = false;
  }
  if (returnLocally && canPlaceFocus()) {
    if (returnTo) returnFocus(returnTo);
    else releaseFocus();
  }
  settle();
}

/** Close the auto popovers standing, newest first, as the opening of a modal from `from`
 *  will, for an owner that reads where the user is before its modal opens, so the
 *  reading finds them handed back: those reported, and those holding `from` in a tree no
 *  one hears. A manual popover is its owner's to close. */
export function dismissPopovers(from: Element | null) {
  const holding: Element[] = [];
  for (let at = from; at; at = renderedParent(at)) if (isAuto(at)) holding.push(at);
  const standing = nativeLayers()
    .map(({ root }) => root)
    .filter(isAuto)
    .toReversed();
  for (const popover of new Set([...holding, ...standing]))
    closeNativeLayer(popover as HTMLElement);
}
