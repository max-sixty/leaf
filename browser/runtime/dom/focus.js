/* Compiled from focus.ts by build/typescript.mjs; edit that file. */ /* Putting the user on an element: the public facade for Leaf's focus primitives.

   Each mechanism lives in its own single-owner module beside this file:
   - `press.ts`: primary pointer press tracking, `pressRecords`, and `onPressAway`.
   - `focus-targets.ts`: focus target queries, tab stops, carets, input counts,
     text-entry predicates, and document keyboard-focus state.
   - `focus-paint.ts`: focus attribute/part painting (`data-lf-focus*`,
     `data-lf-control-focus*`), `--lf-focus-box`, and `--lf-wears-ring`.
   - `focus-location.ts`: current-location state machine, placements with cause
     (`focusDestination`), lent tab stops, label presses, tab-panel presses, and
     modality.
   - `focus-holds.ts`: holding and restoring focus across DOM mutations and keyed
     list replacements (`holdFocus`, `holdCurrentLocation`, `carriedFrom`).
   - `focus-layers.ts`: layer openers, atomic close/hand-back (`closeLayer`,
     `handBack`), reading landing (`landAtReading`), and letting go (`letGo`).

   The selector vocabulary lives in `control-selectors.ts`.
   Its dependencies are structural vocabulary, rendering and writes; importing a
   gesture owner would cycle through its focus dependency. */
import {
  claimReleaseClick,
  onPress,
  onPressAway,
  pressHolds,
  pressing,
  pressRecords,
  standsFor,

} from "./press.js";
import {
  blurFocused,
  canPlaceFocus,
  caretAtKey,
  controlNavigationKeys,
  deepFocus,
  documentHoldsKeys,
  drawn,
  enteredInputCount,
  entryInputCount,
  focusElement,
  holdsTabStop,
  inputCount,
  likeSelector,
  nativeFocusTarget,
  onDocumentKeyboardFocus,
  onUserInput,
  readCaret,
  tabStops,
  takesLetters,
  typesText,

} from "./focus-targets.js";
import { focusBox, ringBox, VISIBLE_FOCUS_MARKS } from "./focus-paint.js";
import {
  currentLocationIn,
  declareFocusPlace,
  flushFocusPaint,
  focusDestination,
  focused,
  focusRevision,
  followingFocus,
  inputInFrame,
  onCurrentLocation,
  onFocusVisibility,
  pressLed,
  recentPlaceInput,
  recoveredLabelFocus,
  visibleFocus,
  watchCurrentLocationIn,
  wearsLentStop,


} from "./focus-location.js";
import { carriedFrom, holdCurrentLocation, holdFocus } from "./focus-holds.js";
import {
  closeLayer,
  declareReading,
  declareRelease,
  handBack,
  landAtReading,
  layerLanding,
  letGo,
  onLanding,
  onLetGo,
  openerOf,
  openLayer,
  release,
  releaseFocus,
} from "./focus-layers.js";


export {
  blurFocused,
  canPlaceFocus,
  caretAtKey,
  carriedFrom,
  claimReleaseClick,
  closeLayer,
  controlNavigationKeys,
  currentLocationIn,
  declareFocusPlace,
  declareReading,
  declareRelease,
  deepFocus,
  documentHoldsKeys,
  drawn,
  enteredInputCount,
  entryInputCount,
  flushFocusPaint,
  focusBox,
  focusDestination,
  focused,
  focusElement,
  focusRevision,
  followingFocus,
  handBack,
  holdCurrentLocation,
  holdFocus,
  holdsTabStop,
  inputCount,
  inputInFrame,
  landAtReading,
  layerLanding,
  letGo,
  likeSelector,
  nativeFocusTarget,
  onCurrentLocation,
  onDocumentKeyboardFocus,
  onFocusVisibility,
  onLanding,
  onLetGo,
  onPress,
  onPressAway,
  onUserInput,
  openerOf,
  openLayer,
  pressHolds,
  pressing,
  pressLed,
  pressRecords,
  readCaret,
  recentPlaceInput,
  recoveredLabelFocus,
  release,
  releaseFocus,
  ringBox,
  standsFor,
  tabStops,
  takesLetters,
  typesText,
  VISIBLE_FOCUS_MARKS,
  visibleFocus,
  watchCurrentLocationIn,
  wearsLentStop,
};
