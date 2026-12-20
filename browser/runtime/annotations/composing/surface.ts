/* The anchored comment box: where it stands, what raises it, and the room it keeps.

   Normal reading mode leaves a plain click on unadorned authored content to the
   browser. Visible native and Leaf controls keep their click actions; text selection
   targets words. Alt-click, `s`, and a visual's “Respond to…” proxy are explicit
   Comment gestures. They pass a stable target from `aimTargetAt` or the visual provider
   into this surface. A whole item or picture names its authored id, while a visual part
   adds its declared token. Comment opens the compact field, whose one primary action is
   Dictate while it is empty and Send once it has words; Other responses opens an
   anchored picker, which Suggest and reactions share, reached by the ⋯ in the empty
   field's corner, Tab from the field outside a list item (in one, Tab nests the item,
   `nestItems` in field-editor-blocks.js), or `e` while the field stands unfocused.
   Opening the picker keeps the field in place on desktop and touch surfaces alike. A
   box that offers a second send (`boxHoldAt`) leaves Tab its native order and opens no
   picker by it: from the field Tab reaches the primary action, then the ⋯ while the
   field is empty, then the second send, and the ⋯ still opens the picker. Escape closes
   the picker; Escape from the field hides the draft. The same anchor resolves both
   states against the target's geometry.
   An active quoted draft whose words change stays beside its containing subject; this is
   placement only and never changes the quote recorded by its eventual send.

   The box a selection or keyboard-selected addressable raises is `.lf-anchored-comment-box`: the
   durable, compact `.lf-response-control`, whose corner holds its Other responses control
   until the draft has words (annotations/composing/selection.js). An explicit addressable target
   opens and focuses that field. On desktop, selecting a passage leaves the field open
   but unfocused. Selection observed outside a completed page gesture, and selection on
   touch screens, is offered in the floating panel's page field instead, whose
   placeholder quotes it; a press on that field comments on the passage, which clears
   the native selection menu and opens this field (`offerSelection`). Until that press
   the native handles and menu have the passage to themselves. The field grows in place
   and never transfers text into a second card. A one-line note uses the shared action corner. A longer one widens
   within the thread card’s measure and then wraps. A transparent envelope fits the
   first message and the card’s metadata and reply slots before typing; only the
   editor paints then.

   The surface the box stands on draws the box (anchored-comment-box.js): a widget's outlet that
   offers its target (anchored-comment-box.js, `commentSeatAtom`), else its home, floating over the
   page or in the floating panel's row. A move between them draws a fresh box, whose
   field takes up the words, caret and history the last held, and the user with them
   (selection.js, `standBox`). Readiness resolves only when the box standing now has
   its field drawn: in an outlet as it stands there, floating once its placement stands
   it (`boxPositioned`); creating an anchored comment box does not claim that it has a place. An
   explicit opening reveals an inline box after it has landed and taken focus; a
   floating presentation owns its own placement and reveal.

   `showBox` places the box; `openAnchoredCommentBox` (annotations/composing/selection.js) binds its field to
   the durable draft and takes the focus decision. Every explicit item and visual route
   passes its resolved anchor to `commentOnTarget`, which focuses the field on the
   target's own draft; an earlier draft stays with its passage. Automatic passage selection opens that passage's own
   durable draft without moving focus. Submitted words still in flight remain owned by
   their original anchor, while a later target starts clean and keeps focus.

   Where `c` would open the box beside a target the user can see, the box already stands
   there, empty, with the key that opens it (`letBoxRest`), so where `c` goes shows before
   the press, as it does for a selection. The user chose this, with
   the key in the panel's row and `c` leaving focus scrolled out of sight
   (`focusedPlace`), accepting a box in the
   margin at every stop of a walk, every Tab and every press that leaves focus on a
   control. With no room in the margin, the box waits for the press (floating-response.js).
   They passed over `c` following only a ringed control, which turned their
   presses inside a question into page comments, and writing about a target in the
   panel's field, which moved every box beside a target. The box at rest is the box in
   its placement, in the frame the field will have, so the press moves nothing; only its
   face stands (`.lf-anchored-comment-box-rest`), with no anchor or anchored comment box behind it. So it holds no
   revision back, takes no Escape step, closes no thread card and builds no editor, and
   it goes with the focus that raised it. It goes in the frame a scroll takes that focus
   out of sight, though its placement would keep it on screen a little longer, carried
   up by the target's foot (comment-placement.js, `scroll-held-in`). From that frame `c`
   opens the panel's field, and a box still on screen would show a key that no longer
   opens it. That resting face is updated synchronously in place inside the box's
   resting press (`letBoxRest`).

   Boot may supply an actual physical placement. The default floating presentation
   owns collision geometry and off-flow reveals in floating-response.js, which this
   owner makes for each floating comment box as it stands (`floatBox`) and does not import; a
   page that draws its own annotations stands the box in the floating panel's row
   without loading that presentation.

   Boot supplies travel, delivery and mode commands to one surface owner, which builds
   the anchored comment box (annotations/composing/selection.js) from them and its own box commands.
   Its constructor binds no document listeners. Its Layers hold them in the document's
   scope: `layer` the keys of `c` and of the box, which every page offers, and
   `selecting` the selection gesture, which a live page hears. */
import { kindWord } from "../../readings/addressable-names.js";
import {
  clearSelection,
  pageRange,
  programmaticSelection,
  selectEnds,
  selectionAtom,
  selectionBackward,
} from "../../dom/native-selection.js";
import { type AtomRead, createStateAtom, readAtom } from "../../base/state-atom.js";
import {
  addressedFocus,
  anchoringIsReady,
  lightSeat,
  rangeHoldsWords,
  resolveAnchor,
  elementOf,
  visualAt,
} from "../../readings/anchor-resolution.js";
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { openedChangeAtom } from "../../features/version.js";
import { threadNamed, threadStateAtom } from "../../records/thread/state.js";
import { CARET_KEYS, selectsAll } from "../../dom/control-selectors.js";
import { bringBackSurfaceOf } from "../../readings/off-flow.js";
import {
  covered,
  outOfWindow,
  placeBox,
  seenRect,
  whenChanges,
} from "../../dom/geometry.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { landGlides } from "../../dom/scrolling.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import {
  targetElement,
  targetPlace,
  targetSegments,
} from "../../readings/resolved-target.js";
import { commentBox, createAnchoredCommentBox } from "./selection.js";
import type { Leaving } from "../../records/dialog-opening.js";
import {
  boxAnchor,
  boxSubject,
  boxPlane,
  boxWithheld,
  commentSeatAtom,
  COMMENT_SESSION,
  anchoredCommentBoxAbout,
  anchoredCommentBoxOpen,
  responseOffer,
  restingOn,
  commentKeys,
} from "./anchored-comment-box.js";

import { EditorSessions } from "../../records/editor-sessions.js";
import { threadInput } from "../../records/thread/landing.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { sayRan } from "../../dom/keyboard/key-scopes.js";
import { GO_TO_OPEN, type KeyScope } from "../../dom/keyboard/key-reading.js";

import { elementById, pageWords } from "../../readings/passages.js";
import { passageStart, rangeOf } from "../../readings/passage-geometry.js";
import {
  leftThePage,
  pageSelection,
  selectsPageWords,
  selectionAnchor,
  snapSelection,
} from "./capture.js";
import {
  coveredBox,
  publishInputHint,
  takesNoWords,
} from "../../records/comment-field.js";
import { drawn, takesLetters } from "../../dom/focus-targets.js";
import { letGo } from "../../dom/focus-layers.js";
import { focusDestination, focused } from "../../dom/focus.js";
import { onPress, onPressAway, pressRecords } from "../../dom/press.js";
import { hostIn, under, upFrom } from "../../lib/shadow-tree.js";
import { nativeLayers } from "../../dom/layer-stack.js";
import { heldQuestion } from "../../records/current-target.js";
import { focusOutOfSight, focusPlace } from "../../readings/user-place.js";

import { coarsePointer, eventSource } from "../../base/pointer.js";
import { landInThread } from "../../records/thread/landing.js";
import { scrollToElement } from "../../features/anchor-travel.js";
import { outletOf } from "../../state/thread/model.js";

import { livePoint } from "../../readings/pointed-place.js";
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Equal,
  Layer,
} from "/vendor/effect-ui.js";
import { registered } from "../../lib/effect-helpers.js";
import { retainUserIntent, restrictUserIntent } from "../../dom/user-intent.js";
import { inChrome } from "../../base/ui-marks.js";
import type {
  Anchor,
  AnchoredCommentBoxParts,
  AnchoredCommentBoxOptions,
} from "./selection.js";
import type { EventMap } from "../../../types/contract.js";
import type { createThreadDestinations } from "../../records/thread/destination.js";
import type { createPassageSelection } from "./capture.js";
import { commentTarget } from "./comment-target.js";
import type { createDesignMode } from "../design.js";
import type { createFloatingResponsePlacement } from "../annotation-overlay/composing/floating-response.js";
import type { CapturedAnchor } from "../../readings/anchor-resolution.js";
import type { PressRecords } from "../../dom/press.js";
import type { SelectionEnd } from "../../dom/native-selection.js";

export type BoxFocusHandoff = { intent: ReturnType<typeof retainUserIntent> };

/** The placement owner's live reading of the composition surface. */
export type ResponseState = {
  anchor: NonNullable<EventMap["comment"]["anchor"]> | null;
  open: boolean;
  rests: boolean;
  floating: boolean;
  target: Element | null;
  resolved: ReturnType<typeof resolveAnchor>;
  captured: boolean;
  pointIn: (target: Element | null) => Element | null;
  composition: () => { field: HTMLElement | null; frame: HTMLElement } | null;
  input: () => HTMLElement | null;
};
type Placement = ReturnType<typeof createFloatingResponsePlacement>;
// A target `c` opens the box beside (`commentTarget`), the same where it names the same
// element and anchor.
type Target = NonNullable<ReturnType<typeof commentTarget>>;
const sameTarget = (a: Target | null, b: Target | null) =>
  a?.element === b?.element && sameAnchor(a?.anchor, b?.anchor);
// Where `c` goes (`reach`), and what shows it (`shown`).
type Reach = {
  title: string;
  box: Element | null;
  onWords: boolean;
  rest: Target | null;
};
type Shown = { hint: { box: Element | null; label: string }; rest: Target | null };

type ThreadDestinations = ReturnType<typeof createThreadDestinations>;
type ResponseOptions = Pick<
  AnchoredCommentBoxOptions,
  "setReact" | "designModeActive" | "openPageThread" | "createComment" | "drawingEdits"
> & {
  rememberSelection: ReturnType<typeof createPassageSelection>["remember"];
  threadHere: ThreadDestinations["threadHere"];
  threadAtCurrentLocation: (get: AtomRead) => string | null;
  threadTarget: ThreadDestinations["threadTarget"];
  visualActionAnchor: (anchor: Anchor | null) => Element | null;
  designTarget: ReturnType<typeof createDesignMode>["target"];
  openOnDesign: ReturnType<typeof createDesignMode>["open"];
  isReactArmed: () => boolean;
  reactionContextContains: (get: AtomRead, element: Element | null) => boolean;
  drawModeActive: () => boolean;
  captureActive: () => boolean;
  dismissThreadView: () => unknown;
  pageComment: {
    box: HTMLElement | null;
    open: () => unknown;
    offer: (passage: { quote: string; comment: () => unknown } | null) => unknown;
  };
  // Where the box stands when no outlet seats it: floating over the page, which the
  // annotation overlay places (`createPlacement`), or, on a page that draws its own
  // annotations, in the floating panel's row, which `revealResponseHome` clears for it.
  revealResponseHome?: (() => unknown) | null;
  createPlacement?: typeof createFloatingResponsePlacement | null | undefined;
};

export function createResponseSurface({
  rememberSelection,
  threadHere,
  threadAtCurrentLocation,
  threadTarget,
  visualActionAnchor,
  designModeActive,
  designTarget,
  openOnDesign,
  isReactArmed,
  reactionContextContains,
  setReact,
  openPageThread,
  drawModeActive,
  captureActive,
  dismissThreadView,
  pageComment,
  revealResponseHome = null,
  createComment,
  drawingEdits,
  createPlacement = null,
}: ResponseOptions) {
  // What the box answers now (anchored-comment-box.js, `boxSubject`), which the keys it
  // reports read through `get`, and so do the page's threads, which outline a target the
  // box stands on and seat an open box in a widget (`boxAnchor`). The box stood again
  // on the same target compares by content (`alike`), so it changes nothing.
  const anchorNow = () => boxSubject.peek().anchor;

  // ---------- selection → comment ----------
  // The target `c` would open the box beside, while the box rests there (`letBoxRest`).
  const resting = () => restingOn.peek();
  const standingAnchor = () => anchorNow() ?? resting()?.anchor ?? null;
  // The row inside the target the gesture that opened this box pointed at, which the box
  // stands level with (readings/pointed-place.js).
  let boxPoint: Element | null = null;
  // The box standing now (selection.js, `standBox`), the field in it, and whether an
  // outlet draws it, as the comment's seat says (anchored-comment-box.js, `commentSeatAtom`).
  const boxElement = () => commentBox()?.element ?? null;
  const boxInput = () => commentBox()?.input ?? null;
  const seated = (get: AtomRead = readAtom) => get(commentSeatAtom) !== null;
  // Whether the box stands in flow: an outlet's, or the floating panel's row on a page
  // that draws its own annotations, where nothing floats it.
  const inFlow = (get: AtomRead = readAtom) => seated(get) || !createPlacement;
  // The floating comment box's placement while that box stands, which the overlay makes for it
  // (`floatBox`), as state the box at rest follows (`restingTarget`).
  const floatPlacement = createStateAtom<Placement | null>(null);
  const floating = () => floatPlacement.peek();
  let boxPositionWaiters: ((ready: boolean) => void)[] = [];
  // The node the user is on while the box holds them, else null: the floating box stands
  // in the document's own tree, an outlet's in its widget's.
  const heldAt = () => {
    const at = focused(readAtom);
    return boxElement()?.contains(inFlow() ? at : hostIn(at, document)) ? at : null;
  };

  const boxDrawn = () => {
    const field = readAtom(anchoredCommentBoxOpen.atom) ? boxInput() : boxElement();
    return Boolean(field && drawn(field));
  };
  const answerBoxPosition = (positioned: boolean) => {
    // Physical completion cannot certify an editor hidden by its current seat.
    // Keep its waiters until a current placement commits it, or cancellation declines.
    if (positioned && !boxDrawn()) return;
    const waiters = boxPositionWaiters;
    boxPositionWaiters = [];
    for (const resolve of waiters) resolve(positioned);
  };

  // Readiness belongs to the box standing now: one an outlet draws stands as it is
  // drawn, the floating one once its placement stands it, and one in the floating
  // panel's row once the row is cleared for it, which the handoff taking the user there
  // does (`revealResponseHome`).
  const boxPositioned = (): Promise<boolean> => {
    if (!anchorNow()) return Promise.resolve(false);
    if (!createPlacement && !seated()) {
      if (boxDrawn()) return Promise.resolve(true);
      // The row the box stands in is cleared for an opening that takes the user there,
      // and the box stands once its field is drawn there (`placed`).
      const revealed =
        readAtom(anchoredCommentBoxOpen.atom) &&
        Boolean(revealResponseHome) &&
        Boolean(boxFocusHandoff?.intent.handoff(() => revealResponseHome?.()));
      return revealed
        ? new Promise((resolve) => boxPositionWaiters.push(resolve))
        : Promise.resolve(false);
    }
    const stands = seated() ? boxElement()?.isConnected : floating()?.ready();
    return stands && boxDrawn()
      ? Promise.resolve(true)
      : new Promise((resolve) => boxPositionWaiters.push(resolve));
  };
  const stopBoxPositioning = ({ reset = false } = {}) => {
    floating()?.stop({ reset });
    if (reset) answerBoxPosition(false);
  };

  // The label of the hold the outlet seating the box offers (records/thread/outlets.js,
  // `SeatOffer`), which the field's second send says (selection.js, `wire`). A comment
  // holds the widget it is about and nothing in it, so the hold is offered only on the
  // widget's own target.
  const boxHoldAt = (get: AtomRead = readAtom) =>
    outletOf({ anchor: boxAnchor(get), about: anchoredCommentBoxAbout(get) })
      ? (get(commentSeatAtom)?.hold ?? null)
      : null;

  // An outlet's geometry is judged only as the box comes into it, as a floating comment box's
  // room is judged only as it opens (`showBox`). A seat the chrome covers, as under the
  // room a panel takes, cannot take the user even where it paints, so the box stays at
  // its home instead. A seat merely scrolled out of the window can take a box as it
  // opens, as a file's comment below a long hunk: the opening's landing brings it in
  // (`landBoxFocus`), and it stays beside its subject. A box the user is writing in
  // stays where it is rather than move to such a seat, since a move takes the user with
  // it and their place in the page too.
  //
  // The outlet the box stands in keeps it wherever news, a scroll or a resize carries
  // the outlet, partly under the panel's row included: moving the box the user is typing
  // in breaks the page holding still under their aim (browser/AGENTS.md), and their next
  // keystroke lands the field clear of the row (annotations/editor-view.js). Judging that
  // outlet again could also loop, since the outlet grows as it takes the box. So an
  // outlet that turns the box away does so for as long as the box stays open on its
  // target (anchored-comment-box.js, `refusedSeats`).
  function admits(element: HTMLElement) {
    // An outlet the page doesn't draw, as one in a closed disclosure or an inactive tab,
    // takes no box: the box stays at its home, where the user sees it and the handoff
    // into it lands (`boxDrawn`).
    if (!drawn(element)) return false;
    let seat: Element | null = element.parentElement;
    while (seat && !(seat.getBoundingClientRect().width > 0)) seat = upFrom(seat);
    const box = seat && placeBox(seat);
    if (!seat || !box) return true;
    if (covered(box, seat)) return false;
    return !(!boxFocusHandoff && outOfWindow(box) && anchoredCommentBox.writing());
  }
  function refuseSeat(element: HTMLElement) {
    const outlet = element.closest("[data-lf-thread-surface]")?.id;
    if (outlet) anchoredCommentBox.refuseSeat(outlet);
  }
  // A box stands (anchored-comment-box.js): once its field stands in its `.lf-anchored-comment-box-draft` wrapper, one in
  // flow, as an outlet or the floating panel's row draws it, stands for those waiting on
  // where the box is (`placed`); a floating one stands once its placement places it.
  function standBox(box: AnchoredCommentBoxParts, inline: boolean) {
    return {
      go: anchoredCommentBox.standBox(box),
      placed: () => {
        if (inline || !createPlacement) answerBoxPosition(true);
      },
    };
  }
  // The floating comment box stands (anchored-comment-box.js, `FloatingPlace`): the overlay places it
  // beside its target for as long as it stands, and hears each draw that shows it again
  // after it waited for room (`shown`).
  function floatBox(element: HTMLElement) {
    if (!createPlacement) return { shown: () => {}, letGo: () => {} };
    const made = createPlacement({
      element,
      response,
      positioned: answerBoxPosition,
      dismiss: () => letGoOfBox(),
    });
    floatPlacement.set(made);
    made.mount();
    // A box standing on a target places itself there.
    if (resting() || (anchorNow() && !seated())) refreshBox();
    return {
      shown: made.shown,
      letGo: () => {
        made.unmount();
        if (floatPlacement.peek() === made) floatPlacement.set(null);
      },
    };
  }

  // Whether a resolution is one this document can still put a box beside, which is not the
  // same question as whether it is on screen. Quoted words that resolve to segments stand
  // wherever they are. A source replacement must not close a draft about its prior
  // revision: an outdated finding falls back to its section, while an identified
  // subject keeps the draft beside its current datum even if the quoted words changed.
  // Everything else stands on its element.
  //
  // One rule, because two callers ask it: placement, below, and the route back to a kept
  // draft, which must not offer a passage this revision no longer holds.
  const standsIn = (anchor: Anchor, found: ReturnType<typeof resolveAnchor>) => {
    if (!found) return false;
    if (anchor.quote) {
      if (targetSegments(found).length) return true;
      if (found.status !== "outdated" && !(anchor.identity && found.datumElement))
        return false;
    }
    return Boolean(targetElement(found));
  };
  // Asked of a stored anchor from outside a live response transaction, where the anchored comment box
  // is down and there is no native selection to read the passage off.
  const responseTarget = (anchor: Anchor | null) => {
    if (!anchor) return null;
    const found = resolveAnchor(anchor);
    if (standsIn(anchor, found)) return found;
    // Reading saved edits or a later revision can replace the words under a live
    // draft. Its original anchor remains the event's meaning; its containing
    // subject supplies only a place to keep the editor visible and editable. An
    // explicitly detached quote never named that subject as its resolved location.
    return readAtom(anchoredCommentBoxOpen.atom) &&
      anchor.quote &&
      !anchor.detached &&
      sameAnchor(anchor, anchorNow())
      ? (found ?? (anchor.element ? resolveAnchor({ element: anchor.element }) : null))
      : null;
  };
  const anchorStands = (anchor: Anchor | null) => Boolean(responseTarget(anchor));
  const boxPointIn = (target: Element | null) => livePoint(target, boxPoint);
  // What the floating comment box's placement reads of the box (`floatBox`).
  const response: ResponseState = {
    get anchor() {
      return standingAnchor();
    },
    get open() {
      return readAtom(anchoredCommentBoxOpen.atom);
    },
    get rests() {
      return Boolean(resting());
    },
    get floating() {
      return placing && !seated();
    },
    get target() {
      return anchorTargetAt(standingAnchor());
    },
    get resolved() {
      return responseTarget(standingAnchor());
    },
    get captured() {
      return boxHoldsCapturedPassage();
    },
    pointIn: boxPointIn,
    composition: () => anchoredCommentBox.composition(),
    input: boxInput,
  };
  // An element response exits to its subject, or the declared proxy representing it
  // where the subject cannot take focus. Resolve that structural parent from the current
  // anchor, so c from a question and an aimed press on the same question unwind alike.
  // There is no saved pre-command focus: being on an option comments on its question,
  // and closing returns to the question itself. A drawing's proxy is the fallback, not
  // the parent, even for a user who pressed it: it is a hidden stand-in for the drawing
  // (control-faces.js, `proxy`), so the drawing, which the user sees, is where they
  // return. A part of a drawing is returned to as travel reaches it, where the drawing
  // names for it (`addressedFocus`), as a chart takes focus itself, settling on its point
  // only if the user lands there. A quoted selection clears to the page, and so does a
  // removed subject, which has no parent to land on: neither names a place.
  const returnPlaces = (anchor: Anchor | null) => {
    if (!anchor || anchor.quote) return [];
    const drawing = anchor.part ? elementOf(anchor) : null;
    const part = drawing && anchor.part ? addressedFocus(drawing, anchor.part) : null;
    return [part, anchorTargetAt(anchor), visualActionAnchor(anchor)];
  };
  // Putting the box away (`putAway`) records, in what the box stands for, where a user
  // it held goes (records/dialog-opening.js, `Leaving`), read before the box goes; the
  // chrome hands them on once the draw that took the box away has committed
  // (anchored-comment-box.js, `LeaveBox`).
  // `putAwayBox` hands a user in the box back to its subject, trying each place in turn:
  // a subject that can't take focus yields to its proxy, and with neither left they go
  // onto the page. `letGoOfBox` lets a user in the box, or on its subject, go onto the
  // page.
  const landingFor = (places: Leaving["places"], from: Element | null): Leaving => ({
    places,
    from,
    intent: retainUserIntent(),
  });
  function putAwayBox() {
    const at = heldAt();
    putAway(at ? landingFor(returnPlaces(anchorNow()), at) : null);
  }
  function letGoOfBox() {
    const at = focused(readAtom);
    const onSubject = returnPlaces(anchorNow()).includes(hostIn(at, document));
    putAway(heldAt() || onSubject ? landingFor([], at) : null);
  }
  // A send lands the user itself, on the conversation it opens (selection.js, `send`),
  // so the box its settlement takes down hands on no one. The call it returns lets go of
  // a user the send landed nowhere, while they still stand in the box and no other
  // anchor has taken it.
  function takeDownBox() {
    showBox(null);
    return () => {
      if (!anchorNow() && heldAt()) letGo();
    };
  }
  // Whether the floating placement places the box the user has: a box no route shows, as
  // `e` raises on an item off screen, stands unplaced (`showBox`'s `place`), and an
  // outlet places the box it draws itself.
  let placing = true;
  const activePlacement = () => (placing && !seated() ? floating() : null);
  // What the box answers changed: the responses it offers, and what its field is called,
  // which the field says itself (selection.js, `wire`). The box draws whether only its
  // target is chosen and what it is called from the same state (anchored-comment-box.js).
  function paintBox() {
    anchoredCommentBox.syncResponseOptions(anchorNow());
  }
  // The box taken down: no anchor, no placement, no open responses or anchored comment box,
  // with where a user it held goes (`leaving`). Both ways it goes, put away and refused
  // room on opening, end here.
  function resetBox(leaving: Leaving | null = null) {
    boxTakingFocus.set(false);
    anchoredCommentBox.closeResponseOptions();
    floating()?.release();
    if (readAtom(anchoredCommentBoxOpen.atom)) anchoredCommentBox.closeBox();
    boxPoint = null;
    stopBoxPositioning({ reset: true });
    boxSubject.set({ anchor: null, leaving });
    placing = true;
    paintBox();
  }
  function putAway(leaving: Leaving | null) {
    letGoOfRest();
    resetBox(leaving);
  }
  function showBox(
    anchor: Anchor | null,
    {
      place = true,
      point = undefined,
      reveal = false,
    }: { place?: boolean; point?: Element | null | undefined; reveal?: boolean } = {},
  ) {
    if (!anchor) return putAway(null);
    letGoOfRest();
    const previous = anchorNow();
    const previousFloating = activePlacement();
    const same = sameAnchor(previous, anchor);
    const keptInline = seated() && same;
    if (!same) {
      if (previous) anchoredCommentBox.closeResponseOptions();
      floating()?.release();
    }
    // A gesture opening the box says where in its target the box stands, `null` for
    // nowhere; re-placing the box on the same anchor keeps where the last one said, and
    // any other anchor starts at its target's top.
    const stands = point !== undefined ? point : same ? boxPoint : null;
    const pointMoved = stands !== boxPoint;
    boxPoint = stands;
    if (!same || !place || pointMoved || (!previousFloating && !keptInline))
      stopBoxPositioning({ reset: true });
    boxSubject.set({ anchor, leaving: null });
    // The box paints in its target's plane: the chrome's for a target in it.
    const target = anchor.element ? elementById(anchor.element) : null;
    boxPlane.set(target && inChrome(target) ? "chrome" : "page");
    placing = place;
    paintBox();
    // A margin control can name an item whose rendered box is currently off
    // screen. `e` still needs the durable anchor so it can extend that existing item;
    // in that route the floating comment box is never painted and placement is deliberately
    // skipped. Every route that actually shows the box keeps the geometry gate. The gate
    // is for opening: the box already being on this anchor, placed again, is
    // withheld rather than put away (standBoxAgain).
    const placement = activePlacement();
    if (placement && !placement.place({ reveal })) {
      if (same && placement.stands()) placement.withhold();
      else resetBox();
    }
    // A box raised on a new target takes the thread card down: the card stands above
    // page-level chrome and may cover the box, and the user has moved on from its thread
    // to a new response, as opening a margin entry's options closes it.
    const standing = anchorNow();
    if (standing && placing && !seated() && !sameAnchor(previous, standing))
      dismissThreadView();
  }
  let dismissedSelectionKeyup = false;
  function dismissBox() {
    dismissedSelectionKeyup = Boolean(pageSelection() || anchorNow()?.quote);
    // Through the selection's own writer, so the next key reads the words gone.
    clearSelection(pageSelection());
    putAwayBox();
  }
  function refreshBox() {
    if (resting()) floating()?.place();
    const anchor = anchorNow();
    if (!anchor || !activePlacement()) return;
    // A bare selection's box is the selection's, and goes with it.
    if (
      anchor.quote &&
      !readAtom(anchoredCommentBoxOpen.atom) &&
      !boxHoldsCapturedPassage()
    )
      updateBox();
    else standBoxAgain();
  }
  // Stands the box the user already has again. Geometry says where it stands, never
  // whether: the box goes when a gesture puts it away or when its subject leaves the
  // document, and never because a scroll, a resize, a panel or a closed disclosure left
  // it no attachment. The default floating editor follows its passage out of view;
  // Resume writing reveals that same field. A box with no usable room is withheld,
  // draft, anchor and all, and the next
  // placement that finds room stands it again.
  function standBoxAgain() {
    const placement = floating();
    if (!(placement?.stands() ?? anchorStands(anchorNow()))) {
      letGoOfBox();
      return false;
    }
    if (!placement || placement.place()) return true;
    placement.withhold();
    return false;
  }
  // The durable anchor names the authored coordinate an event can replay, while the
  // margin needs the rendered seat the gesture is visibly on. Those are deliberately
  // different for selected words inside a paragraph without an ID: the event names its
  // enclosing section, but the box, margin row, note and reaction receipt all stand at
  // the resolved `place`, lifted out of a shadow root by `lightSeat`.
  //
  // Asked of any anchor rather than only of the current one: a draft the anchored comment box put
  // away carries its own anchor and nothing else in the runtime can say which block that
  // draft is about, which is what the route back to it has to travel to.
  const anchorTargetAt = (anchor: Anchor | null) => {
    if (!anchor) return null;
    const found = responseTarget(anchor);
    if (!found) return null;
    if (!anchor.quote) return targetElement(found);
    return lightSeat(targetPlace(found));
  };
  const anchorTravelAt = (anchor: Anchor | null) => {
    const start = anchor?.quote
      ? passageStart(targetSegments(resolveAnchor(anchor)))
      : [];
    return start.length ? rangeOf(start) : anchorTargetAt(anchor);
  };
  const boxTargetAt = () => anchorTargetAt(anchorNow());

  // Opening Comment is an overlay gesture. Any visible part of its subject is
  // enough to open it: the physical presenter owns its attachment and measure, so
  // this asks only whether any of it is seen, not whether a landing would show more
  // (readings/landing-scroll.js, `alreadyShown`, which a short subject cut by an edge is not).
  // Only a stale current location or a resumed draft whose subject is wholly out of view needs
  // travel (including revealing a closed ancestor), before placement measures it.
  function bringForward(addressable: Element | null) {
    if (addressable && !seenRect(addressable, new Map()))
      scrollToElement(addressable, "instant");
  }

  // Every explicit target gesture ends here. The gesture has already resolved its stable
  // authored anchor; this command owns the one transition from that target into Comment.
  // Focusing the field drops any older browser selection, and the field opens on the
  // target's own draft, leaving an earlier one with its passage. Escape resolves the
  // same structural parent for every entry route.
  function commentOnTarget({
    anchor,
    element = null,
    point = null,
  }: {
    anchor: Anchor;
    element?: Element | null;
    point?: Element | null;
  }) {
    stopSelectionUpdate();
    bringForward(element);
    targetActivation = true;
    const selection = getSelection();
    if (selection?.rangeCount) selection.removeAllRanges();
    openComment(anchor, "", { point });
    setTimeout(() => {
      targetActivation = false;
      // A browser command or touch handle can replace the visual target while its
      // selectionchange is held out above. Re-read once the explicit activation is
      // complete so that real later selection is not discarded with the focus collapse.
      selectionChanged();
    });
  }
  // Focusing text entry collapses a native page selection. Hold that browser-authored
  // selectionchange out of updateBox: the durable anchor is already captured, and letting
  // the collapse re-read it as no selection dismisses the field the user just entered.
  function focusBoxComment() {
    if (!anchorNow()) return;
    stopSelectionUpdate();
    const handoff = beginBoxFocus();
    if (!readAtom(anchoredCommentBoxOpen.atom)) {
      openComment(structuredClone(anchorNow()), "");
      return;
    }
    const anchor = structuredClone(anchorNow());
    const element = boxElement();
    if (element) bringBackSurfaceOf(element);
    showBox(anchor, { reveal: true });
    void landBoxFocus(handoff, anchor, () => sameAnchor(anchor, anchorNow()));
  }
  const showBoxOptions = ({ reaction = false } = {}) =>
    anchoredCommentBox.setResponseOptions(true, {
      focus: reaction ? "reaction" : "first",
    });
  // The response field follows any selection that stores page words. Even a one-character
  // quote carries its section and exact surrounding context, so the resolver can identify
  // its occurrence without guessing from quote length.
  const hasQuote = (
    anchor: Anchor | CapturedAnchor | null,
  ): anchor is Anchor & { quote: string } => Boolean(anchor?.quote?.trim());
  // Whether words stand selected on the page, which a comment on the selection would
  // quote, read without the context a capture reads around them (`selectedWords`).
  const hasPageSelectionTarget = (get: AtomRead = readAtom) => {
    get(selectionAtom);
    const selection = pageSelection();
    return selection !== null && rangeHoldsWords(pageRange(selection));
  };

  // Observed selection belongs to the browser until Comment is pressed. Native handles
  // and browser commands owe the page no pointer/key completion, and selectionchange
  // carries the same trusted notification for a script's endpoint write. It can offer
  // the current passage, but cannot authorize replacing an anchored comment box or its draft.
  // That menu can stand on either side of the words; never compete with it by raising
  // a second adjacent surface. The floating panel's page field offers the current
  // selection instead (panel/field-controller.ts, `selectedWords`): its placeholder quotes the
  // words, and a press there comments on them. The press reads the selection again
  // where it still stands, as a source refresh that kept its native endpoints leaves
  // it, and otherwise takes the anchor read when it last settled, since a field taking
  // focus, or a tap on iOS, can drop the page's selection before the press ends.
  const offeredSelection = createStateAtom<(Anchor & { quote: string }) | null>(null);
  const offerSelection = (anchor: (Anchor & { quote: string }) | null) => {
    if (anchor === offeredSelection.peek()) return;
    offeredSelection.set(anchor);
    pageComment.offer(
      anchor
        ? {
            quote: anchor.quote,
            comment: () => commentOnSelection(selectedWords() ?? anchor),
          }
        : null,
    );
  };
  // The words selected on the page, as the passage a comment on them quotes, or null
  // while none are or anchoring can't quote them yet.
  const selectedWords = (get: AtomRead = readAtom) => {
    get(selectionAtom);
    const selection = anchoringIsReady(get) ? pageSelection() : null;
    const anchor = selection ? selectionAnchor(selection) : null;
    return hasQuote(anchor) ? anchor : null;
  };
  const commentOnSelection = (anchor: Anchor | null) => {
    offerSelection(null);
    if (!hasQuote(anchor)) return;
    stopSelectionUpdate();
    openComment(anchor, "");
  };

  // Whether a press is still selecting words. They are the press's until it completes,
  // which offers or places whatever it selected (`updateBox`), so no box stands for them
  // meanwhile: the panel's field quotes none, whatever else asks, such as a key released
  // mid-press, and no box shows `c` for them (`commentDestination`).
  const pressSelecting = (get: AtomRead = readAtom) =>
    Boolean(get(selectingPress.atom)?.());
  // The panel's field offers the selected words while no box stands for them.
  function observeSelection() {
    const words = pressSelecting() ? null : selectedWords();
    offerSelection(words && !sameAnchor(words, anchorNow()) ? words : null);
  }

  function updateBox() {
    if (!anchoringIsReady()) {
      offerSelection(null);
      putAwayBox();
      return;
    }
    const sel = pageSelection();
    const anchor = sel ? selectionAnchor(sel) : null;
    if (
      (coarsePointer.matches || !createPlacement) &&
      hasQuote(anchor) &&
      (!boxHoldsCapturedPassage() || !sameAnchor(anchor, anchorNow()))
    ) {
      offerSelection(anchor);
      return;
    }
    offerSelection(null);
    if (hasQuote(anchor)) {
      // A fast keyboard action can capture this completed native selection before the
      // pointer gesture's queued update arrives. That later update is the same target,
      // not a request to reopen its anchored comment box: reopening calls closeReactions
      // and would collapse choices immediately after `e` exposed them.
      if (sameAnchor(anchor, anchorNow())) {
        floating()?.place();
        return;
      }
      // Selecting words is still the browser's gesture. Open Leaf's response field beside
      // them without moving focus into it, so the live Selection remains available to Copy
      // and the native context menu. An explicit Comment press uses the same field and
      // focuses it through focusBoxComment below.
      openComment(anchor, "", { focus: false });
    } else if (anchorNow()?.quote && !boxHoldsCapturedPassage()) putAwayBox();
  }
  // Where the pointer stopped is not the question; where the selection is, is. The guard
  // exists so a mouseup inside the runtime's layer — a click in the panel, the anchored comment box —
  // can't re-decide the response surface out from under an open draft. A drag that ends on a widget's
  // control is the opposite case: the user was selecting that control's label, and a
  // tab's name runs to within a few pixels of the strip button's padding, so the mouseup
  // lands on chrome while the selection is the page's. The snap runs in the same queued
  // step that raises the field, so the box lands beside the selection as snapped and
  // the capture reads the one the user is looking at — and only for the primary
  // button, because a right button's release precedes its context menu, and growing the
  // selection there rewrites what Copy was aimed at.
  //
  // Selection opening is counted work in the next rendering pass: the native
  // release finishes first, while the page cannot claim to be settled ahead of its field.
  // A queued step belongs to the gesture that queued it, and the next press may begin
  // before it runs. Then the selection it would act on is not the one it was queued
  // for: it is the drag under way, and `snapSelection` rewrites that drag mid-gesture.
  // Chromium does not resume extending a selection it has been handed through
  // `setBaseAndExtent`, so the pointer's remaining travel is lost and a sweep from
  // "paragraph" to "carrying" ends up captured as "paragraph" — the user's own hand
  // is slow enough that the step always ran first, and a loaded machine hands out that
  // ordering freely. The press under way owns the selection and queues its own step on
  // its own release, so standing down here drops no work.
  //
  // The shared retained intent asks whether a newer gesture has begun, including
  // Escape before the queued frame, which no press records, and the step outlives the
  // press that queued it.
  let selectionUpdate: {
    ticket: ReturnType<typeof nextRender>;
    intent: ReturnType<typeof retainUserIntent>;
  } | null = null;
  function stopSelectionUpdate() {
    if (selectionUpdate) cancelRender(selectionUpdate.ticket);
    selectionUpdate = null;
  }
  const deferSelectionUpdate = (update: () => unknown) => {
    const mayUpdate = retainUserIntent();
    stopSelectionUpdate();
    const ticket = nextRender(() => {
      selectionUpdate = null;
      if (!mayUpdate()) return;
      update();
    });
    selectionUpdate = { ticket, intent: mayUpdate };
  };
  const scheduleSelectionUpdate = () => {
    // Keep this gesture's pending snap, but replace work a newer gesture retired.
    if (selectionUpdate?.intent()) return;
    deferSelectionUpdate(updateBox);
  };
  // What the press under way began with and has done, kept against the press (dom/press.js,
  // `pressRecords`), so none of it outlasts the press: a release a widget stopped, or one
  // let go off the window, leaves nothing for the next selectionchange to read.
  //
  // - `selecting`: a primary-button press begun in page words owns their selection
  //   until it finishes it, at a finger's or pen's release or a mouse's compatibility
  //   mouseup. It is the press's retained intent (dom/user-intent.js), since the press
  //   belongs to the content it began on and a newer input supersedes it: a bounded
  //   reading region can take native focus after pointerdown, and the previous focus is
  //   not its owner.
  // - `point`, `dragged`: where it began, and whether it has since moved off it.
  // - `range`, `backward`: what the drag has held inside the document
  //   (`rememberPointerSelection`).
  // - `away`: whether the hand last moved over something other than page words, such as
  //   the layer. The selection alone can't say: over the layer's own words the browser
  //   can leave its far end on the page's last words, inside the document while the
  //   range holds everything after the press.
  // - `claimed`: a widget turned the press into a different gesture after pointerdown.
  //   `preventDefault` on its bubbling pointermove is the shared claim boundary: the
  //   selection surface must not restore the range it captured before that claim.
  // - `words`: the page's own words the press began with (the click door below).
  // - `action`: a press on the response surface's own controls, or on chrome while a
  //   passage is offered, which holds selectionchange out until the press is over.
  type PagePress = {
    selecting: ReturnType<typeof retainUserIntent> | null;
    point: { x: number; y: number };
    dragged: boolean;
    range: Range | null;
    backward: boolean;
    away: boolean;
    claimed: boolean;
    words: string;
    action: boolean;
  };
  const pagePresses: PressRecords<PagePress> = pressRecords();
  // The intent of the press selecting page words while one does (`PagePress.selecting`),
  // which a reading follows through `get`: written where a press takes words up or lets
  // them go, and as the press is over, however it ended.
  const selectingPress = createStateAtom<PagePress["selecting"]>(null);
  const selectWith = (press: PagePress, selecting: PagePress["selecting"]) => {
    press.selecting = selecting;
    selectingPress.set(selecting);
  };
  let targetActivation = false;
  // Whether the comment box is taking focus, from the handoff that marks it until focus
  // lands or the handoff lets go, and while focus stands in it: state that where `c`
  // goes reads through `get` (`boxHoldsCapturedPassage`).
  const boxTakingFocus = createStateAtom(false);
  // Which handoff the mark belongs to. The mark itself is one bit, so a landing that only
  // read the bit could not tell its own handoff's mark from a later one's, and releasing
  // on the way out would drop a mark still being held for a focus yet to land.
  let boxFocusHandoff: BoxFocusHandoff | null = null;
  const beginBoxFocus = () => {
    boxTakingFocus.set(true);
    const handoff: BoxFocusHandoff = {
      intent: retainUserIntent({
        available: () => boxFocusHandoff === handoff,
      }),
    };
    boxFocusHandoff = handoff;
    return handoff;
  };
  const endBoxFocus = (handoff: BoxFocusHandoff | null = null) => {
    if (handoff && handoff !== boxFocusHandoff) return;
    boxTakingFocus.set(false);
    boxFocusHandoff = null;
  };
  // Every handoff lands here. It is marked at once and lands a frame or more later, and
  // the user owns the page for the whole of that gap: a passage selected when it lands
  // that this anchored comment box did not open on is theirs, taken since, and focusing the field
  // would collapse it before anything could read it. Standing down releases the mark with
  // it, so the collapse the mark holds out cannot outlive the focus it was holding it for.
  function landBoxFocus(
    handoff: BoxFocusHandoff,
    anchor: Anchor | null,
    stands: () => boolean,
  ) {
    handoff.intent = restrictUserIntent(
      handoff.intent,
      () =>
        readAtom(anchoredCommentBoxOpen.atom) &&
        stands() &&
        sameAnchor(anchor, anchorNow()),
    );
    return boxPositioned().then((positioned) => {
      if (handoff !== boxFocusHandoff) return false;
      const taken = pageSelection();
      const words = taken ? selectionAnchor(taken) : null;
      // Landed where the handoff was let through and the browser put focus in the field.
      let focusedThere = false;
      const landed =
        positioned &&
        (!hasQuote(words) || sameAnchor(words, anchor)) &&
        handoff.intent.handoff(() => {
          const input = boxInput();
          if (!input) return;
          focusedThere = focusDestination(input, "move") !== null;
          if (focusedThere && inFlow()) scrollIntoView(input, { block: "nearest" });
        }) &&
        focusedThere;
      // Landed, the user is writing there, which no longer opens the box: the field's
      // focus keeps the mark from here (`fieldFocused`), and an outlet off the window
      // turns the box away again (`admits`).
      if (landed) boxFocusHandoff = null;
      else endBoxFocus();
      return landed;
    });
  }

  function openComment(
    anchor: Anchor | null,
    text: string,
    options: Parameters<
      ReturnType<typeof createAnchoredCommentBox>["openAnchoredCommentBox"]
    >[2] = {},
  ) {
    return anchoredCommentBox.openAnchoredCommentBox(anchor, text, options);
  }
  function boxHoldsCapturedPassage(get: AtomRead = readAtom) {
    const at = focused(get, inFlow(get) ? null : document);
    return (
      get(boxTakingFocus.atom) ||
      Boolean(boxElement()?.contains(at)) ||
      reactionContextContains(get, at)
    );
  }
  // The user coming into the comment's field, and leaving it (selection.js, `standBox`).
  const fieldFocused = () => {
    stopSelectionUpdate();
    offerSelection(null);
    boxTakingFocus.set(true);
  };
  const fieldBlurred = () => boxTakingFocus.set(false);
  // A press on the box at rest (anchored-comment-box.js), which leaves focus on its target, the
  // one that raised it, until the press opens the field.
  const pressRest = () => {
    const target = resting();
    if (target) commentOnTarget(target);
  };
  // What this drag has had inside the document, kept against a release that ends holding
  // something else. Only while both ends and the hand are still in it: `pageSelection`
  // answers for the end the press began at, which stays in the page for the whole of a
  // drag that leaves it, so without the far end and the hand (`away`) this would remember
  // the runaway range itself and have nothing to put back.
  const rememberPointerSelection = (press: PagePress) => {
    const selection = pageSelection();
    if (!selection || press.away || leftThePage(selection)) return;
    const anchor = selectionAnchor(selection);
    if (hasQuote(anchor)) {
      press.range = pageRange(selection).cloneRange();
      press.backward = selectionBackward(selection);
    }
  };

  const finishPointerSelection = (ev: PointerEvent) => {
    if (drawModeActive()) return;
    const press = pagePresses.kept();
    if (!press?.selecting) return;
    // Opening or acting in chrome is a route away from the page, not a new selection
    // gesture. Keep the native touch passage verbatim while focus moves
    // through the floating panel, its popovers, and their controls.
    if (offeredSelection.peek() && inChrome(eventSource(ev))) {
      selectWith(press, null);
      return;
    }
    // A mouse pointer is followed by the compatibility mouseup below, which performs the
    // sentence snap before opening the field. Opening from pointerup first would focus the
    // field and collapse the still-unsnapped Selection before mouseup can finish it.
    // Touch/pen and cancellation owe us no compatibility mouse event, so they keep this
    // direct route.
    if (ev.type === "pointerup" && ev.pointerType === "mouse") return;
    const selected = press.selecting() && !press.claimed;
    selectWith(press, null);
    if (!selected) return;
    rememberSelection();
    scheduleSelectionUpdate();
  };
  // A press on the response surface's controls holds selectionchange out until it is
  // over, after the compatibility events its release owes (dom/press.js, `pressing`), so the
  // focus collapse it causes is not read as the user's. Native selectionchange may have
  // coalesced that collapse and a later passage meanwhile, so the live selection is read
  // as the press goes, through the same guards as a native notification.
  const rereadAfterAction = () =>
    pagePresses.kept()?.action ? selectionChanged : null;

  // The response surface getting out of the way of a press away from it (dom/press.js,
  // `onPressAway`), which is a fact about the press rather than about who receives it, so
  // a press the aim or a design mode claims from the page puts it away too. A press on
  // the visual the box stands for keeps it, as does a stroke in a draw mode or a capture's
  // drag, which go on into the draft the anchored comment box holds. A native modal owns its press,
  // the command reference's included, which goes by its own light dismissal
  // (`closedby`), and the anchored comment box behind it stays inert.
  function pressedAway(path: EventTarget[]) {
    if (
      drawModeActive() ||
      captureActive() ||
      nativeLayers().some((layer) => layer.kind === "modal")
    )
      return false;
    // The node pressed, not the widget host a shadow tree retargets it to: core controls
    // seated in a widget surface stay inside their own anchored comment box or reaction layer.
    const [origin] = path;
    const target = origin instanceof Element ? origin : null;
    // A release outside the document can begin its path at window, which has no
    // visual place to compare with the open anchored comment box.
    const visual = target ? visualAt(target) : null;
    const anchor = anchorNow();
    const sameVisual =
      visual &&
      !anchor?.quote &&
      anchor?.element === visual.id &&
      anchor.part === visual.part?.id;
    return (
      !sameVisual &&
      !target?.closest(
        ".lf-anchored-comment-box, .lf-react-surface, .lf-anchored-comment-box-draft",
      ) &&
      !reactionContextContains(readAtom, target)
    );
  }
  // The box stands down for a press away, and as the user enters a page mode or a
  // reading or writing surface (dom/page-modes.js, `PageModeSurfaces`). The press goes
  // away as it completes, after its own focus change has placed the user where it
  // landed, so the box lets go only of a user it still holds: one who pressed its
  // subject, or anything else that takes focus, stays there.
  function standDown() {
    if (readAtom(anchoredCommentBoxOpen.atom)) anchoredCommentBox.closeBox();
    const at = heldAt();
    if (anchorNow()) putAway(at ? landingFor([], at) : null);
    // The armed react press goes with the box it was armed on.
    setReact(false);
  }

  const boxFrameAt = () => activePlacement()?.frame() ?? null;
  const boxPointAt = () => boxPointIn(boxTargetAt());

  // The anchored comment box this box's field belongs to, built once every surface command it reads
  // exists and before the commands below that read it. The two answer each other at every
  // gesture, so one owner builds both and boot wires neither to the other.
  const anchoredCommentBox = createAnchoredCommentBox({
    setReact,
    designModeActive,
    fieldFocused,
    fieldBlurred,
    openPageThread,
    anchorTravelAt,
    boxAnchorAt: boxAnchor,
    boxPointAt,
    boxFrameAt,
    boxPositioned,
    beginBoxFocus,
    endBoxFocus,
    landBoxFocus,
    showBox,
    letGoOfBox,
    takeDownBox,
    createComment,
    drawingEdits,
  });

  // Touch handles and browser selection commands do not owe the page a mouseup or keyup.
  // During a pointer drag, the completed gesture below remains the one that snaps and
  // places the passage; presses on the action surface must not retract their own target.
  function selectionChanged() {
    const automatic = programmaticSelection(getSelection());
    const press = pagePresses.kept();
    if (press?.selecting?.()) {
      rememberPointerSelection(press);
      if (coarsePointer.matches && !press.claimed) rememberSelection();
      observeSelection();
      return;
    }
    // Words selected in a box are the box's, so a box holding focus offers no passage.
    if (takesLetters(focused(readAtom))) {
      offerSelection(null);
      retireBarePassage();
      return;
    }
    // Focus and action handoffs own the captured target while the browser collapses
    // its selection. Outside those handoffs, observe the browser's live passage;
    // only the completed page gesture above/below may replace the anchored comment box.
    if (press?.action || targetActivation) return;
    const selection = pageSelection();
    if (coarsePointer.matches && selection && !automatic) rememberSelection(selection);
    observeSelection();
    retireBarePassage();
  }
  // A bare passage is selected words the box stands beside, which the user has neither
  // entered nor written in. Its box is the browser selection's, and stands only while
  // the browser still holds those words. Focusing Comment captures the passage, and a
  // written draft keeps it even after focus moves elsewhere; neither belongs to the
  // native selection then.
  const barePassage = (get: AtomRead = readAtom) => {
    const passage = boxAnchor(get);
    return passage?.quote &&
      !boxHoldsCapturedPassage(get) &&
      !anchoredCommentBox.anchoredCommentBoxHolds(get)
      ? passage
      : null;
  };
  // Other words selected, or none, end a bare passage. A box that takes the selection,
  // as page search's does, ends it too, however soon focus leaves the box again. Only a
  // bare passage's box reads the selection here, so a keystroke in a box reads nothing.
  // A press under way leaves the box until the press completes (`selectionChanged`), and
  // meanwhile `c` reads the same rule (`commentDestination`).
  function retireBarePassage() {
    const passage = barePassage();
    if (!passage || (pageSelection() && !anchoringIsReady())) return;
    if (!sameAnchor(selectedWords(), passage)) putAwayBox();
  }

  // The selection gesture's listeners, by pointer and by keyboard, for as long as a live
  // page's root stands.
  const selecting = Layer.effectDiscard(
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      coarsePointer.addEventListener("change", observeSelection, { signal });
      document.addEventListener(
        "pointerdown",
        (ev) => {
          if (drawModeActive()) return;
          // Read here, ahead of the browser's own collapse, so what the press took is told
          // from what it merely landed in.
          const stood = pageSelection();
          // A second contact is no part of the press under way.
          if (!ev.isPrimary) return;
          // Admission reads the press's origin across widget shadow roots. The host
          // also contains runtime editors and controls, which are not page prose.
          const target = eventSource(ev);
          const selecting = ev.button === 0 && pageWords(target);
          const press = pagePresses.keep(ev, {
            selecting: selecting ? retainUserIntent({ source: target }) : null,
            point: { x: ev.clientX, y: ev.clientY },
            dragged: false,
            range: null,
            backward: false,
            away: false,
            claimed: false,
            words: stood ? stood.toString() : "",
            action:
              (offeredSelection.peek() && inChrome(target)) ||
              Boolean(
                target instanceof Element &&
                target.closest(".lf-react-surface, .lf-anchored-comment-box-draft"),
              ),
          });
          if (pagePresses.kept() === press) selectingPress.set(press.selecting);
          if (selecting && stood && target && pageRange(stood).intersectsNode(target))
            rememberPointerSelection(press);
        },
        { capture: true, signal },
      );
      yield* registered(() => onPress(() => rereadAfterAction));
      document.addEventListener(
        "pointermove",
        (ev) => {
          if (drawModeActive()) return;
          const press = pagePresses.kept();
          if (!press?.selecting) return;
          if (ev.defaultPrevented) {
            press.claimed = true;
            return;
          }
          press.dragged ||=
            Math.hypot(ev.clientX - press.point.x, ev.clientY - press.point.y) > 3;
          press.away = !pageWords(eventSource(ev));
        },
        { signal },
      );
      document.addEventListener(
        "touchstart",
        (ev) => {
          // The native touch event follows pointerdown and is the same selecting press.
          // Capture its input generation at that producer, before handles can adjust it.
          const press = pagePresses.kept();
          if (press?.selecting)
            selectWith(press, retainUserIntent({ source: eventSource(ev) }));
        },
        { signal },
      );
      document.addEventListener("pointerup", finishPointerSelection, { signal });
      document.addEventListener("pointercancel", finishPointerSelection, { signal });
      document.addEventListener("selectionchange", selectionChanged, { signal });
      document.addEventListener(
        "mouseup",
        (ev) => {
          if (drawModeActive()) return;
          const press = pagePresses.kept();
          // Only a gesture begun in page words owns their selection. A release from
          // chrome (such as resizing a panel) must not snap an existing passage.
          if (!press?.selecting) return;
          const selectedOnPage = press.selecting();
          selectWith(press, null);
          if (press.claimed || press.action || !selectedOnPage) return;
          const selection = pageSelection();
          const selected = selection ? selectionAnchor(selection) : null;
          // A drag whose far end left the document is the same release as one that ended holding
          // nothing: what the user meant is what the drag had before the pointer crossed out,
          // and the range this press remembered is that. Without it, a hand a few words along a
          // paragraph overshooting the layer would capture and mark far more than it held, and
          // name the whole document in the field — because past the page's last words the
          // browser extends through everything between (leftThePage, annotations/composing/capture.js).
          // A release with the hand over the layer (`away`) has left it too, wherever the
          // browser put the selection's far end.
          //
          // Asked here and nowhere shared, because the gesture is what tells this from ⌘A: select
          // all means the document and lands its far end past the page by definition, and it
          // arrives through the keyboard's route, which never comes past this line.
          const escaped = press.dragged && (press.away || leftThePage());
          const completed =
            press.dragged && (escaped || !hasQuote(selected)) ? press.range : null;
          const selectedByGesture =
            press.dragged || ev.detail > 1 || selection?.toString() !== press.words;
          // Put the drag's words back and keep the user's completed selection now, before
          // its deferred snap. Escape or a next gesture, such as the key that opens a
          // comment, can legitimately arrive before that frame; it must still find the
          // passage the drag selected, even where the browser's far end landed on a widget's
          // drawing that stands before its words. The snap below refines that same gesture.
          if (completed) {
            const head: SelectionEnd = [
              completed.startContainer,
              completed.startOffset,
            ];
            const tail: SelectionEnd = [completed.endContainer, completed.endOffset];
            selectEnds(press.backward ? tail : head, press.backward ? head : tail);
          }
          if (selectedByGesture && (completed || (hasQuote(selected) && !escaped)))
            rememberSelection();
          deferSelectionUpdate(() => {
            if (escaped && !completed) {
              // A drag that crossed out before it covered anything has no passage to offer and
              // no words to put back. The browser's own selection stays where it is — the user
              // can still copy it — and the response surface says nothing about it.
              putAwayBox();
              return;
            }
            if (ev.button === 0) snapSelection();
            if (selectedByGesture) rememberSelection();
            updateBox();
          });
        },
        { signal },
      );
      // Selections made from the keyboard (shift-arrows, ⌘A) deserve the same comment box.
      // Typing in a box never does, whatever is selected elsewhere.
      document.addEventListener(
        "keyup",
        (ev) => {
          if (dismissedSelectionKeyup) {
            dismissedSelectionKeyup = false;
            if (ev.key === "Escape") return;
          }
          if (isReactArmed()) return;
          const target = eventSource(ev);
          if (takesLetters(target) || inChrome(target)) return;
          if (!pageWords(target) && !pageSelection()) return;
          if ((ev.shiftKey && CARET_KEYS.includes(ev.key)) || selectsAll(ev)) {
            rememberSelection();
            scheduleSelectionUpdate();
          } else observeSelection();
        },
        { signal },
      );
      yield* registered(() => onPressAway(pressedAway, standDown));
    }),
  );

  // What a plain click on the page means, decided once, for the one listener that hears
  // it (annotations/comment-marks.js, `CommentMarkSurface`): whether the click is left
  // to what it lands on, which a mark answers by opening its thread. Design mode
  // changes the grammar: a click comments on the block it landed in, read where it
  // landed rather than at a widget host, since a Leaf surface the widget seats in its
  // shadow tree answers for itself (annotations/design.js). Unadorned authored content
  // keeps the browser's native meaning; Comment targeting belongs to Alt-click, `s`, and
  // the visual proxies instead.
  //
  // A press that ends holding words it did not begin with took them, and is that
  // selection's mouseup rather than a click on whatever lies under it: the user was
  // reaching for the words, and the 💬 is already up on them (updateBox, on the same
  // mouseup). The same complaint `offerAttributes`' mark answers for a press on a
  // control (reachedForWords), and it governs the whole of what a click on prose means: the
  // block Design mode comments on, and the thread a mark opens. Marked words show it
  // most: a gesture inside one would travel to its thread, and with Threads open the
  // reply box it lands in would collapse the selection the user just made, taking the
  // words and the 💬 with it.
  //
  // Asked of what this press changed rather than of the current selection those two
  // have to read, because a mark is a painted range with no element to put the question
  // to, and because the state alone is too strict: a press landing inside words already
  // selected keeps them through its own mousedown, so it would refuse the press that
  // opens the very mark the user just picked out. That press is also the only way the
  // two readings can come out the same, since every other gesture moves the selection
  // before its click.
  //
  // Changed, and not "dragged": how far the pointer travelled covers one of the three
  // ways a user takes words, and a double-click's second press and a shift-click's
  // extension both arrive here having just taken some without moving it at all.
  function pageClick(ev: MouseEvent) {
    if (drawModeActive()) return false;
    const target = eventSource(ev);
    if (!pageWords(target)) return false;
    const words = pageSelection();
    const press = pagePresses.kept();
    if (words && words.toString() !== (press?.words ?? "")) return false;
    if (!designModeActive()) return true;
    const design = designTarget(target);
    if (design) openOnDesign(design);
    return false;
  }

  // ---------- where "comment" goes ----------
  // The thread the user is in, and the box it is written in. Two
  // containers hold one and the user can enter either: the panel's thread, and a thread
  // drawn on the page, in a card or in a widget's outlet.
  // They are one question — a press meaning "say something about this" belongs to the box
  // of the thread the user is already in — so they get one reading rather than a
  // rule for the panel and a different one for the page.
  //
  // One of the two is in the chrome, which is not the exception it looks like: page scope
  // already crosses there. A page key that takes the user somewhere owes them an answer
  // once they are there.
  //
  // One live aim and then one climb, rather than four cases. A selection outranks
  // position; a captured target does too until the user is elsewhere. The draft
  // keeps its words independently of which target the next press names. Below the
  // aim, the answer walks
  // outward from where they are — the nearest thread's box, then the nearest
  // addressable element, then the page, which is what is left when they are
  // nowhere in it. An element anchor answers in its own word (a figure, a card), the way
  // the panel names one. Every destination is a box to write in and says so in the same
  // sentence; the word is what varies.
  const commenting = (word: string) => ({
    title: `comment on the ${word}`,
  });
  // The element and threads where focus puts the user. Focus they have scrolled out of
  // sight puts them nowhere in the page, so `c` writes where they are reading rather than
  // taking them back to it: a walk's stop scrolled away from took the page back 1949 px
  // at the median, and they backed out of 4 presses in 7 (panel/page-keys/controller.js lets go
  // of it on any key).
  // A reading through `get` follows the judgement of whether focus is in sight
  // (`focusOutOfSight`); a press as it runs (`now`) asks it of the page then.
  function focusedPlace(get: AtomRead, now: boolean) {
    const at = focused(get);
    const away = now ? focusPlace() === null : at && focusOutOfSight(get, at);
    if (at && at !== document.body && away)
      return { here: null, threadId: null, reply: null };
    return {
      here: commentTarget(get),
      threadId: threadAtCurrentLocation(get),
      // The reply box of the thread the user is at: the one they hold, else the one
      // drawn with their place (`threadHere`).
      reply: threadInput(get, threadHere(get)),
    };
  }
  // `onWords` marks a destination where c puts the caret in the words its box holds now.
  // The comment box moved to where the user stands is no such place: it opens on that
  // place's own draft, whatever words the box holds.
  function commentDestination(
    get: AtomRead,
    now = false,
  ): {
    title: string;
    box: Element | null;
    onWords?: boolean;
    go: () => unknown;
    rest?: NonNullable<ReturnType<typeof commentTarget>>;
  } {
    const anchor = boxAnchor(get);
    // Words selected on the page outrank where the user stands, and a comment on them
    // opens beside them. The box standing for those words carries c: the panel's field
    // while it quotes them, since a press there comments on them too, or the box beside
    // them. A box standing for other words carries none, and words a press is still
    // selecting have no box, though the old words' box stands until the press completes.
    // Only the box needs to know which words are selected, so the title and the press
    // read none of them.
    if (anchoringIsReady(get) && hasPageSelectionTarget(get))
      return {
        ...commenting("selection"),
        get box() {
          if (pressSelecting(get)) return null;
          const words = selectedWords(get);
          if (sameAnchor(words, get(offeredSelection.atom))) return pageComment.box;
          return sameAnchor(words, anchor) ? (commentBox(get)?.input ?? null) : null;
        },
        // Placed beside the words as they stand, like a target's box below.
        go: () => {
          landGlides();
          commentOnSelection(selectedWords());
        },
      };
    const { here, threadId, reply } = focusedPlace(get, now);
    // The thread drawn with the user's place (`threadHere`), such as the card beside it,
    // is one place with it, so its reply box is where c writes, even where the thread is
    // about a block enclosing what they stand on: the box they see is the one c names,
    // rather than a new thread on the question the card stands beside, which would close
    // the card they are reading. That thread starts from `s`, which chooses an element.
    // An undrawn thread continues only where it is about what they stand on: its target
    // lies within the element they stand at — the question holding focus, answered or
    // not, else the element itself — as a question's options group does when the user
    // holds one of its marks, or it names the very target they stand on, as a thread on
    // the point a chart's keys stand on does, whose mark is not the element focus holds.
    // So with no card shown, an element inside a commented block takes a thread of its
    // own, and a selection still starts one on its words.

    const target = threadId && threadTarget(get, threadId);
    const subject =
      threadId &&
      (!here ||
        (target && under(target, heldQuestion(get) ?? here.element)) ||
        sameAnchor(threadNamed(threadId, get(threadStateAtom))?.anchor, here.anchor));
    // A captured passage outranks the focus it preceded, but a kept draft is not a
    // current target. Read both page and thread location before choosing the aim.
    // After the user lands elsewhere, Comment names that new place and opens its own
    // draft, the old words staying with theirs. The element holding a passage is
    // elsewhere too: the user standing on it is about the whole element, not the words
    // the draft quotes. A bare passage's words are no longer selected here, so its box
    // is no destination, even while a press under way still shows it.
    if (
      anchor &&
      !barePassage(get) &&
      (boxHoldsCapturedPassage(get) ||
        (!reply && !subject && (!here || sameAnchor(here.anchor, anchor))))
    )
      return {
        ...commenting(
          anchor.quote
            ? "selection"
            : kindWord(elementById(anchor.element)) || "element",
        ),
        box: commentBox(get)?.input ?? null,
        onWords: true,
        go: focusBoxComment,
      };
    if (reply)
      return {
        ...commenting("thread"),
        box: reply,
        onWords: true,
        go: () => {
          anchoredCommentBox.leaveForThread();
          landInThread(reply);
        },
      };
    if (subject)
      return {
        ...commenting("thread"),
        box: null,
        go: async () => {
          const destination = await openPageThread(threadId, {
            part: "reply",
            travel: false,
          });
          if (!destination) return;
          anchoredCommentBox.leaveForThread();
          landInThread(destination);
        },
      };
    // The box opens beside the target the user stands on. While the box stands beside
    // another subject, its box is not where c writes, so it shows no c.
    if (here)
      return {
        ...commenting(here.anchor.datum ? "item" : kindWord(here.element)),
        box: anchor ? null : (commentBox(get)?.input ?? null),
        rest: here,
        // The box's placement measures its target where it stands, so the glides under
        // way land first (dom/scrolling.js, `landGlides`): `c` pressed as `m` sets off
        // opens the box beside the ask where `m` lands it, where a box placed mid-glide
        // took the side with room then and ended off screen with focus in it.
        go: () => {
          landGlides();
          commentOnTarget(here);
        },
      };
    // The page's own box is the floating panel's field.
    return {
      ...commenting("page"),
      box: pageComment.box,
      onWords: true,
      go: pageComment.open,
    };
  }

  // Where `c` goes from where the user is, read through `get`: what it does there (its
  // title), the box it enters, whether it puts the caret in the words that box holds
  // (`onWords`), and the target it opens the box beside, where it does. The key's row,
  // the keys' chips, Go-to's `c` and what shows where `c` goes (`shown`) read this one
  // reading. The press reads the destination again as it runs (`go`): a key pressed on a
  // control the user has scrolled away from lets go of it first and acts from what they
  // see (panel/page-keys/controller.ts), which moves the destination between the reading
  // the key was bound from and the press.
  const reach = Atom.make((get): Reach => {
    const { title, box, onWords, rest } = commentDestination(get);
    return { title, box, onWords: Boolean(onWords), rest: rest ?? null };
  }).pipe(
    Atom.withEquality(
      (a: Reach, b: Reach) =>
        a.title === b.title &&
        a.box === b.box &&
        a.onWords === b.onWords &&
        sameTarget(a.rest, b.rest),
    ),
  );
  // What `c` does from where the user is, which its row and the keys it shows take: its
  // title and whether it would run.
  const commentReading = Atom.make((get) => {
    const { title, box } = get(reach);
    // A selection made before the anchor pass has run can't be quoted yet, and
    // commenting on the page instead is not what the user asked for — so the press
    // waits. A box that takes no words now, as the panel's field while a mode stands
    // (panel/field-readings.js, `still`), is no place for c to write; words selected on
    // the page still are, since a comment on them opens a box of its own.
    const does: KeyScope["rows"][number]["does"] =
      !anchoringIsReady(get) && selectsPageWords(get)
        ? "pending"
        : hasPageSelectionTarget(get) || !takesNoWords(get, box)
          ? "runs"
          : "unavailable";
    return { title, does };
  }).pipe(Atom.withEquality(Equal.equals));
  /** The box `c` enters from where the user is, and while its words cover its
   *  placeholder, the corner its key is worn in (records/comment-field.js, `coveredBox`), for the hints
   *  that show the key on the box. */
  const commentBadge = (get: AtomRead) => {
    const { box, onWords } = get(reach);
    return { box, seat: onWords ? (coveredBox(get, box)?.key ?? null) : null };
  };

  // The target the box rests beside, read through `get`: the one `c` would open it on,
  // while no box stands on a target, the floating box has its placement, no words stand
  // selected and no change is opened. Whether the user can see the target is judged
  // where the box is placed (`letBoxRest`).
  const restingTarget = (get: AtomRead) => {
    get(selectionAtom);
    if (
      boxAnchor(get) ||
      !get(floatPlacement.atom) ||
      pageSelection() ||
      get(openedChangeAtom)
    )
      return null;
    return get(reach).rest;
  };
  // What shows where `c` goes (`showWhereCommentGoes`): the box it enters and the keys
  // that make the press, which that box's placeholder says, and the target the box rests
  // beside while a key makes the press. A finger, an unfocused document, or a frame
  // holding focus (such as a live sample) is shown no keys, so it is shown no box
  // waiting for one.
  const shown = Atom.make((get): Shown => {
    const label = commentKeys(get).join(" ");
    return {
      hint: { box: get(reach).box, label },
      rest: label ? restingTarget(get) : null,
    };
  }).pipe(
    Atom.withEquality(
      (a: Shown, b: Shown) =>
        a.hint.box === b.hint.box &&
        a.hint.label === b.hint.label &&
        sameTarget(a.rest, b.rest),
    ),
  );
  // A move to another target places the box afresh and keeps whether it waits for room,
  // which the new placement answers; only the box going away lets go of that.
  function letGoOfRest() {
    if (!resting()) return;
    restingOn.set(null);
    floating()?.stop({ reset: true });
    floating()?.release();
  }
  // The box at rest beside `next`, the target the frame's reading names, while the user
  // can see it, else let go of (`showWhereCommentGoes`).
  function letBoxRest(next: Target | null) {
    const target = next && seenRect(next.element, new Map()) ? next : null;
    if (!target) {
      letGoOfRest();
      return;
    }
    const was = resting();
    if (was && !sameAnchor(target.anchor, was.anchor))
      floating()?.stop({ reset: true });
    // The box draws the face it rests with from the target (anchored-comment-box.js, `restFace`).
    restingOn.set(target);
    if (was && sameAnchor(target.anchor, was.anchor)) return;
    placing = true;
    boxPlane.set("page");
    floating()?.place();
  }

  // c goes where commenting happens: a live selection gets the anchored comment box (what the floating
  // button does), an element click's pending 💬 gets that, an open thread the user is
  // being in gets its own reply box, the item they are in gets the box
  // belonging to it, and otherwise the page's general box, the floating panel's field. c
  // names and focuses the box directly; g T independently names the list. Never the panel's collapse: c doubled as the toggle once, so with the panel
  // standing open the key that promised “comment” answered “close”. Backing out is
  // whatever the box is standing in.
  //
  // Current location outranks the page; a live selection or a newly captured target outranks
  const declarePageCommentKeys = () =>
    declareKeys(
      Atom.make((get): readonly KeyScope[] => {
        const { title, does } = get(commentReading);
        return [
          {
            scope: "page",
            title: null,
            stands: "page",
            rows: [
              // The surfaces name the destination in front of the user rather than the
              // capability: "Comment" covered all four and so promised none of them. It
              // goes to the destination it names, revealing a box off screen.
              { command: "comment.create", title, keys: ["c"], travels: true, does },
              // `g C` opens the panel's page comment field (`pageComment.open`), which
              // exits any active page mode and stands down any floating comment box (keeping
              // drafts) before focusing the field.
              {
                command: "comment.page",
                title: "Comment field",
                keys: [],
                through: { command: GO_TO_OPEN, binding: "Shift+c" },
                travels: true,
                does: "runs",
              },
            ],
          },
        ];
      }).pipe(Atom.withEquality(Equal.equals)),
      (row, _scope, binding) => {
        if (row.command === "comment.page") pageComment.open();
        else void commentDestination(readAtom, true).go();
        sayRan(row, binding);
      },
    );

  // Tab opens responses from the editor, outside a list item, where the editor takes
  // Tab to nest it; attachments keep native traversal, and so does a box offering a
  // second send (`boxHoldAt`), which Tab reaches past Send. Its control is the ⋯ in the
  // field's corner (selection.js, `standBox`).
  const toggleBoxOptions = anchoredCommentBox.toggleOptions;

  // The anchored comment box, while it stands open: its Escape closes it from anywhere, its draft
  // kept, and its other responses open on Tab in its box. The box carries the place's
  // name (selection.js), so its keys work wherever the user is in it. The anchored comment box's
  // Escape is its own rather than the box's, because the box may not have focus — the
  // user clicked away and the anchored comment box still stands, holding their draft. The selection
  // or captured target is let go of after it, as the innermost thing the user is
  // holding (`selection`), asked first of the target: a read of the selection after an
  // edit lays the page out.
  const anchoredCommentBoxKeys = Atom.make((get): readonly KeyScope[] => {
    const optionsOpen = anchoredCommentBox.responseOptionsAreOpen(get);
    const withheld = get(boxWithheld.atom);
    const holds = (boxAnchor(get) && !withheld) || selectsPageWords(get);
    return [
      ...(get(anchoredCommentBoxOpen.atom) && !withheld
        ? [
            {
              scope: "comment-box" as const,
              title: "In the comment box",
              stands: "open" as const,
              rows: [
                {
                  command: "comment.box.close",
                  keys: ["Escape"],
                  title: anchoredCommentBox.anchoredCommentBoxHolds(get)
                    ? "close — draft kept"
                    : "close",
                  does: optionsOpen ? ("unavailable" as const) : ("runs" as const),
                },
                ...(focused(get) === commentBox(get)?.input
                  ? [
                      {
                        command: "comment.options",
                        keys: optionsOpen || boxHoldAt(get) ? [] : ["Tab"],
                        title: "other responses",
                        does: responseOffer(get).opens
                          ? ("runs" as const)
                          : ("unavailable" as const),
                      },
                    ]
                  : []),
              ],
            },
          ]
        : []),
      ...(holds
        ? [
            {
              scope: "selection" as const,
              title: null,
              stands: "page" as const,
              rows: [
                {
                  command: "selection.dismiss",
                  keys: ["Escape"],
                  title: "unselect",
                  does: "runs" as const,
                },
              ],
            },
          ]
        : []),
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  const declareBoxKeys = () =>
    declareKeys(anchoredCommentBoxKeys, (row, _scope, binding) => {
      if (row.command === "comment.options") toggleBoxOptions();
      else dismissBox();
      sayRan(row, binding);
    });

  // What every page's surface keeps for as long as the document's root stands: the
  // comment's editing session, which outlives each passage's box, so what one box hands
  // the next is there as it stands (records/editor-sessions.js); the press's end letting
  // go of the words it selected; and the keys of `c` and of the box.
  const layer = Layer.effectDiscard(
    Effect.gen(function* () {
      yield* (yield* EditorSessions).keep(COMMENT_SESSION);
      yield* registered(() => onPress(() => () => () => void selectingPress.set(null)));
      yield* registered(declarePageCommentKeys);
      yield* registered(declareBoxKeys);
    }),
  );

  return {
    standDown,
    pendingAnchoredCommentBox: anchoredCommentBox.pendingAnchoredCommentBox,
    openDraft: anchoredCommentBox.openDraft,
    openAnchoredCommentBox: anchoredCommentBox.openAnchoredCommentBox,
    openAnchoredCommentBoxWithMedia: anchoredCommentBox.openAnchoredCommentBoxWithMedia,
    syncResponseOptions: anchoredCommentBox.syncResponseOptions,
    draftDrawing: anchoredCommentBox.draftDrawing,
    setDraftDrawing: anchoredCommentBox.setDraftDrawing,
    commentBadge,
    // What shows where `c` goes (`showWhereCommentGoes`).
    shows: { reach, shown, rest: letBoxRest },
    boxPositioned,
    showBox,
    refreshBox,
    boxTargetAt,
    putAwayBox,
    commentOnTarget,
    showBoxOptions,
    hasPageSelectionTarget,
    updateBox,
    boxAnchorAt: boxAnchor,
    pageClick,
    // What the boxes standing on each surface act by (anchored-comment-box.js, `CommentBox`).
    box: {
      admits,
      refuseSeat,
      standBox,
      floatBox,
      pressComment: anchoredCommentBox.pressComment,
      pressRest,
      pressSuggest: anchoredCommentBox.pressSuggest,
      closeOptions: anchoredCommentBox.closeResponseOptions,
      leaveOptions: anchoredCommentBox.leaveResponseOptions,
      toggleOptions: anchoredCommentBox.toggleOptions,
      save: anchoredCommentBox.saveComment,
      send: anchoredCommentBox.sendComment,
      undoStroke: anchoredCommentBox.undoStroke,
      removeDrawing: anchoredCommentBox.removeDrawing,
    },
    layer,
    selecting,
  };
}

/** The response surface the application makes with the chrome's other controllers,
 *  which the Layers that reach it require. */
export class ResponseSurface extends Context.Service<
  ResponseSurface,
  ReturnType<typeof createResponseSurface>
>()("leaf/ResponseSurface") {}

/** What shows where `c` goes, for as long as a live page stands: the key on the box it
 *  enters, which that box's placeholder says (records/comment-field.js,
 *  `publishInputHint`), and the floating box at rest beside the target it would open the
 *  box on, while the user can see that target (`letBoxRest`). It is the one writer of
 *  both. It follows the surface's reading of them (`shown`) and, in the frame's pass
 *  after the reading moves, reads it afresh and publishes it then. A reading reads some
 *  facts where they stand, such as the page's selection and a thread's reply box, and
 *  one can move before the event that invalidates it; and one gesture can move where the
 *  user is in several steps before the frame, as a resolve's state moves and then the
 *  landing its draw issues, so what shows is where the gesture left the user. The pass
 *  can run more than one round in a frame (lib/frame-pass.js), so a step taken in a
 *  later round of it publishes again in that frame, after what the earlier round read.
 *  A command reads where `c` goes as it runs (`commentDestination`).
 *
 *  The target the box would rest beside is watched for as long as the reading names it
 *  (dom/geometry.js, `whenChanges`), so a scroll, a resize or a change of the page's
 *  layout that takes it out of the user's sight or brings it back publishes again. */
export const showWhereCommentGoes = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const { reach, shown, rest } = (yield* ResponseSurface).shows;
    let frame = 0;
    let watched: Element | null = null;
    let unwatch: (() => void) | null = null;
    const publishSoon = () => {
      frame ||= nextRender(publish);
    };
    const watch = (element: Element | null) => {
      if (element === watched) return;
      unwatch?.();
      unwatch = null;
      watched = element;
      if (element)
        unwatch = whenChanges((clips) => seenRect(element, clips), publishSoon, [
          element,
        ]);
    };
    function publish() {
      try {
        registry.refresh(reach);
        registry.refresh(shown);
        const now = registry.get(shown);
        publishInputHint(now?.hint ?? null);
        watch(now?.rest?.element ?? null);
        rest(now?.rest ?? null);
      } finally {
        frame = 0;
      }
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => registry.subscribe(shown, publishSoon, { immediate: true })),
      (stop) =>
        Effect.sync(() => {
          stop();
          cancelRender(frame);
          frame = 0;
          watch(null);
          publishInputHint(null);
          rest(null);
        }),
    );
  }),
);
