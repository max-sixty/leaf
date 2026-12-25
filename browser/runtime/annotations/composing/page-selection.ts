/* The selection gesture: the words the user selects on the page, and the box or the offer
   they raise.

   On desktop, selecting a passage opens the comment box beside it, unfocused, once the
   gesture completes, with the words snapped to where the user aimed (capture.js,
   `snapSelection`), so the live selection stays the browser's to copy. Selection seen
   outside a completed page gesture, and selection on touch screens, is offered in the
   floating panel's page field instead (`offeredWords`; panel/field.js), whose placeholder
   quotes it: native handles and menus owe the page no pointer or key completion, so an
   observed selection can't authorize replacing a box or its draft, and that menu can
   stand on either side of the words, so no second surface is raised beside it. A press on
   that field comments on the passage (`commentOnWords`).

   A plain click or tap on the page's content lets go of the words selected before it,
   so `c` never quotes words the user has since pointed away from, unless the click works
   a control or link, or the page cancelled its mousedown (`letGoAtClick`). Browsers do
   this over words and blank paper, but over a picture, canvas, video, drawn shape or
   `user-select: none` box some keep the words, and no `user-select` value makes them all
   let go. The caret goes to what was clicked, since Firefox starts Tab there. The click
   decides, as a second finger, a scroll or a drag of a selection's handle sends none. */
import { sameAnchor } from "../../base/anchor-coordinate.js";
import { coarsePointer, eventSource } from "../../base/pointer.js";
import {
  type AtomRead,
  createStateAtom,
  readAtom,
  type StateReading,
} from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { CARET_KEYS, PRESSES, selectsAll } from "../../dom/control-selectors.js";
import { currentLocationIn, focused, focusLost } from "../../dom/focus.js";
import { landAtReading } from "../../dom/focus-layers.js";
import { takesLetters } from "../../dom/focus-targets.js";
import { placeBox } from "../../dom/geometry.js";
import {
  clearSelection,
  pageRange,
  programmaticSelection,
  selectEnds,
  selectionAtom,
  selectionBackward,
  userCaret,
} from "../../dom/native-selection.js";
import { onPress, onPressAway, pressRecords } from "../../dom/press.js";
import { nativeLayers } from "../../dom/layer-stack.js";
import { pageModeStands } from "../../dom/page-modes.js";
import { retainUserIntent, type UserIntent } from "../../dom/user-intent.js";
import { registered } from "../../lib/effect-helpers.js";
import { cancelRender, nextRender } from "../../lib/frame-pass.js";
import { plainPress } from "../../lib/keys.js";
import {
  closestAcross,
  isElement,
  renderedParent,
  under,
} from "../../lib/shadow-tree.js";
import {
  anchoringIsReady,
  type CapturedAnchor,
  rangeHoldsWords,
  visualAt,
} from "../../readings/anchor-resolution.js";
import { pageWords } from "../../readings/passages.js";
import type { Anchor } from "../../../types/domain.js";
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { standingReactions } from "../margin-reactions.js";
import { boxAnchor, boxHoldsWork, HOME, stood, takingFocus } from "./box.js";
import { openBox, putAwayBox, refreshBox, standDownBox } from "./box-acts.js";
import {
  leftThePage,
  pageSelection,
  rememberPassage,
  selectionAnchor,
  snapSelection,
} from "./capture.js";

const drawModeStands = () => pageModeStands(readAtom, "draw");
type Quoted = Anchor & { quote: string };
// Any selection that stores page words: even a one-character quote carries its section
// and exact context, so the resolver finds its occurrence without guessing from length.
const hasQuote = (anchor: Anchor | CapturedAnchor | null): anchor is Quoted =>
  Boolean(anchor?.quote?.trim());
/** Whether words stand selected on the page, which a comment on the selection would
 *  quote, read through `get` without the context a capture reads around them. */
export const holdsSelectedWords = (get: AtomRead) => {
  get(selectionAtom);
  const selection = pageSelection();
  return selection !== null && rangeHoldsWords(pageRange(selection));
};
/** The words selected on the page, as the passage a comment on them quotes, or null while
 *  none are or anchoring can't quote them yet. */
export const selectedWords = (get: AtomRead = readAtom) => {
  get(selectionAtom);
  const selection = anchoringIsReady(get) ? pageSelection() : null;
  const anchor = selection ? selectionAnchor(selection) : null;
  return hasQuote(anchor) ? anchor : null;
};
const offered = createStateAtom<Quoted | null>(null, { equals: sameAnchor });
/** The words selected on the page that a press on the floating panel's field comments on
 *  (panel/field.js), or null. They stay one object while the same words stay selected. */
export const offeredWords: StateReading<Quoted | null> = offered;
/** Whether the panel's field offers words to a finger, which has no other way to comment
 *  on them. */
export const offersToFinger = (get: AtomRead) =>
  get(offeredWords.atom) !== null && coarsePointer.matches;
/** Where the words selected on the page stand in the window, or null while none are. */
export const selectedBox = () => {
  const selection = pageSelection();
  return selection && placeBox(pageRange(selection));
};
/** Comments on the selected words, read again where they still stand, and otherwise on
 *  the passage read when they last settled, since a field taking focus, or a tap on iOS,
 *  can drop the page's selection before the press ends. */
export const commentOnWords = (settled: Quoted | null = null) => {
  const words = selectedWords() ?? settled;
  offered.set(null);
  if (words) openBox(words);
};

// ---------------------------------------------------------------------------
// The box a passage raises
// ---------------------------------------------------------------------------

/** Whether the box holds the user, or focus on its way to them, read through `get`. */
export const boxHoldsUser = (get: AtomRead) =>
  get(takingFocus) || currentLocationIn(get, get(stood.atom)?.element ?? null);
/** The passage the box stands beside while the user has neither entered nor written in
 *  it, read through `get`: its box is the browser selection's, and stands only while the
 *  browser still holds those words. Focusing the field captures the passage, and a
 *  written draft keeps it even after focus moves elsewhere. */
export const barePassage = (get: AtomRead) => {
  const anchor = boxAnchor(get);
  return anchor?.quote && !boxHoldsUser(get) && !boxHoldsWork(get) ? anchor : null;
};
// The intent of the press selecting page words while one does: a primary-button press
// begun in them owns their selection until it finishes it, at a finger's or pen's release
// or a mouse's compatibility mouseup. The press belongs to the content it began on, and a
// newer input supersedes it, since a bounded reading region can take native focus after
// pointerdown and the previous focus is not its owner. The words are the press's until it
// completes, so no box or offer stands for them meanwhile. Not under a finger, whose
// offer follows the selection: Safari on iOS 27 holds back the release of a finger that
// dragged a selection's handle until the next one lands.
// A press leaves the user where they were until it takes focus somewhere (dom/focus.js,
// `focused`), so focus still there doesn't end the press's intent.
const selecting = createStateAtom<UserIntent | null>(null);
const selectFrom = (source: Node | null) =>
  selecting.set(retainUserIntent({ source, fallback: focused(readAtom) }));
export const pressSelecting = (get: AtomRead) =>
  !coarsePointer.matches && Boolean(get(selecting.atom)?.());

// The panel's field offers the selected words while no box stands for them.
const offerWords = () => {
  const words = pressSelecting(readAtom) ? null : selectedWords();
  offered.set(words && !sameAnchor(words, boxAnchor(readAtom)) ? words : null);
};
// Other words selected, or none, end a bare passage. A box that takes the selection, as
// page search's does, ends it too, however soon focus leaves the box again. The passage's
// own field took them if the caret is in it, though the browser can say so only once the
// user has left it.
const retireBarePassage = () => {
  const passage = barePassage(readAtom);
  if (!passage || (pageSelection() && !anchoringIsReady())) return;
  const box = stood.peek()?.element;
  if (box && under(userCaret()?.element ?? null, box)) return;
  if (!sameAnchor(selectedWords(), passage)) putAwayBox();
};
/** The box, or the offer, for the words selected now, as a completed gesture leaves them.
 *  A keyboard action can capture a completed selection before its gesture's queued update
 *  arrives, so the same passage again is no request to reopen its box. */
export function raiseSelection() {
  const at = boxAnchor(readAtom);
  const words = selectedWords();
  const beside = words !== null && sameAnchor(words, at);
  const holdsUser = boxHoldsUser(readAtom);
  const offers = coarsePointer.matches || HOME === "panel";
  if (words && offers && !(beside && holdsUser)) return void offered.set(words);
  offered.set(null);
  if (beside) refreshBox();
  else if (words) openBox(words, { focus: false });
  else if (!anchoringIsReady() || (at?.quote && !holdsUser)) putAwayBox();
}
/** Escape lets go of the selection and the box's captured target. */
export function dismissSelection() {
  const selection = pageSelection();
  const words = selection && pageRange(selection).startContainer;
  // Through the selection's own writer, so the next key reads the words gone.
  clearSelection(selection);
  putAwayBox();
  // Firefox starts Tab at the selection, so taking it off sends Tab back to the page's
  // first control unless the user lands where the words stand.
  if (words && focusLost(readAtom))
    landAtReading(isElement(words) ? words : renderedParent(words));
}

// ---------------------------------------------------------------------------
// The gesture
// ---------------------------------------------------------------------------

// Raising a selection is counted work in the next rendering pass: the native release
// finishes first, while the page cannot claim to be settled ahead of its field. It
// belongs to the gesture that queued it: the next press may begin before it runs, and
// then the selection is the drag under way, which `snapSelection` would rewrite
// mid-gesture, and Chromium does not resume extending a selection it has been handed. The
// press under way queues its own step on its own release, so standing down drops no work.
// A box that has taken the user since keeps them.
let queued: { ticket: ReturnType<typeof nextRender>; intent: UserIntent } | null = null;
const queue = (raise: () => unknown, intent: UserIntent) => {
  if (queued) cancelRender(queued.ticket);
  const ticket = nextRender(() => {
    queued = null;
    if (intent() && !readAtom(takingFocus)) raise();
  });
  queued = { ticket, intent };
};
// Keep this gesture's pending snap, but replace work a newer gesture retired.
const queueRaise = (intent: UserIntent) => {
  if (!queued?.intent()) queue(raiseSelection, intent);
};

// What the press under way began with and has done, kept against the press
// (dom/press.js, `pressRecords`), so none of it outlasts the press.
type PagePress = {
  // Where it began, and whether it has since moved off it.
  point: { x: number; y: number };
  dragged: boolean;
  // What the drag has held inside the document (`rememberRange`).
  range: Range | null;
  backward: boolean;
  // Whether the hand last moved over something other than page words, such as the layer.
  // The selection alone can't say: over the layer's own words the browser can leave its
  // far end on the page's last words, inside the document while the range holds
  // everything after the press.
  away: boolean;
  // Whether a widget turned the press into a different gesture after pointerdown:
  // `preventDefault` on its bubbling pointermove is the shared claim boundary.
  claimed: boolean;
  // The page's own words the press began with.
  words: string;
  // Its mousedown, whose cancellation keeps the selection as it is.
  down: MouseEvent | null;
  // A press on the box's own controls, or on chrome while a passage is offered, which
  // holds selectionchange out until the press is over.
  action: boolean;
};
const presses = pressRecords<PagePress>();

// What this drag has had inside the document, kept against a release that ends holding
// something else. Only while both ends and the hand are still in it: `pageSelection`
// answers for the end the press began at, which stays in the page for the whole of a drag
// that leaves it.
const rememberRange = (press: PagePress) => {
  const selection = pageSelection();
  if (!selection || press.away || leftThePage(selection)) return;
  if (!hasQuote(selectionAnchor(selection))) return;
  press.range = pageRange(selection).cloneRange();
  press.backward = selectionBackward(selection);
};

function pressed(ev: PointerEvent) {
  // A second contact is no part of the press under way.
  if (drawModeStands() || !ev.isPrimary) return;
  // Read here, ahead of the browser's own collapse, so what the press took is told from
  // what it merely landed in.
  const words = pageSelection();
  // The press's origin across widget shadow roots, whose host also contains runtime
  // editors and controls, which are not page prose.
  const target = eventSource(ev);
  const selects = ev.button === 0 && pageWords(target);
  const press = presses.keep(ev, {
    point: { x: ev.clientX, y: ev.clientY },
    dragged: false,
    range: null,
    backward: false,
    away: false,
    claimed: false,
    words: words ? words.toString() : "",
    down: null,
    action:
      (offeredWords.peek() !== null && inChrome(target)) ||
      Boolean(
        target instanceof Element &&
        target.closest(".lf-react-surface, .lf-anchored-comment-box-draft"),
      ),
  });
  if (presses.kept() !== press) return;
  if (selects) selectFrom(target);
  else selecting.set(null);
  if (selects && words && target && pageRange(words).intersectsNode(target))
    rememberRange(press);
}
function moved(ev: PointerEvent) {
  const press = presses.kept();
  if (drawModeStands() || !press || !selecting.peek()) return;
  if (ev.defaultPrevented) {
    press.claimed = true;
    return;
  }
  press.dragged ||=
    Math.hypot(ev.clientX - press.point.x, ev.clientY - press.point.y) > 3;
  press.away = !pageWords(eventSource(ev));
}
// A finger's or a pen's release, or a cancelled press. A mouse pointer is followed by the
// compatibility mouseup below, which performs the sentence snap before the field opens.
function released(ev: PointerEvent) {
  const press = presses.kept();
  const intent = selecting.peek();
  if (drawModeStands() || !press || !intent) return;
  // Opening or acting in chrome is a route away from the page, not a new selection: the
  // native touch passage stands while focus moves through the panel and its controls.
  const offered = offeredWords.peek() !== null && inChrome(eventSource(ev));
  if (!offered && ev.type === "pointerup" && ev.pointerType === "mouse") return;
  selecting.set(null);
  if (offered || !intent() || press.claimed) return;
  rememberPassage();
  queueRaise(intent);
}
// Where the pointer stopped is not the question; where the selection is, is. A mouseup
// inside the runtime's layer can't re-decide the box out from under an open draft, while a
// drag that ends on a widget's control was selecting that control's label. The snap runs
// in the same queued step that raises the field, and only for the primary button, because
// a right button's release precedes its context menu, and growing the selection there
// rewrites what Copy was aimed at.
function mouseReleased(ev: MouseEvent) {
  const press = presses.kept();
  const intent = selecting.peek();
  // Only a gesture begun in page words owns their selection: a release from chrome, such
  // as resizing a panel, must not snap an existing passage.
  if (drawModeStands() || !press || !intent) return;
  const stands = intent();
  selecting.set(null);
  if (press.claimed || press.action || !stands) return;
  const selection = pageSelection();
  const quoted = hasQuote(selection ? selectionAnchor(selection) : null);
  // A drag whose far end left the document is the same release as one that ended holding
  // nothing: what the user meant is what the drag had before the pointer crossed out. Past
  // the page's last words the browser extends through everything between (capture.js,
  // `leftThePage`), and a release with the hand over the layer has left it too. Asked here
  // and nowhere shared, because the gesture is what tells this from ⌘A, which means the
  // document and lands its far end past the page by definition.
  const escaped = press.dragged && (press.away || leftThePage());
  const completed = press.dragged && (escaped || !quoted) ? press.range : null;
  const byGesture =
    press.dragged || ev.detail > 1 || selection?.toString() !== press.words;
  // Put the drag's words back and keep the completed selection now, before its deferred
  // snap: Escape, or the key that opens a comment, can legitimately arrive first.
  if (completed) {
    const { startContainer, startOffset, endContainer, endOffset } = completed;
    const head: [Node, number] = [startContainer, startOffset];
    const tail: [Node, number] = [endContainer, endOffset];
    if (press.backward) selectEnds(tail, head);
    else selectEnds(head, tail);
  }
  if (byGesture && (completed || (quoted && !escaped))) rememberPassage();
  queue(() => {
    // A drag that crossed out before it covered anything has no passage to offer and no
    // words to put back. The browser's own selection stays, to copy.
    if (escaped && !completed) return putAwayBox();
    if (ev.button === 0) snapSelection();
    if (byGesture) rememberPassage();
    raiseSelection();
  }, intent);
}
// Touch handles and browser selection commands owe the page no mouseup or keyup. During a
// drag the completed gesture snaps and places the passage, and a press on the box's
// controls must not retract its own target. Words selected in a box are the box's, so one
// holding focus offers no passage.
function selectionChanged() {
  const automatic = programmaticSelection(getSelection());
  const press = presses.kept();
  if (press && selecting.peek()?.()) {
    rememberRange(press);
    if (coarsePointer.matches && !press.claimed) rememberPassage();
    return offerWords();
  }
  if (takesLetters(focused(readAtom))) offered.set(null);
  else if (press?.action) return;
  else {
    const selection = pageSelection();
    if (coarsePointer.matches && selection && !automatic) rememberPassage(selection);
    offerWords();
  }
  retireBarePassage();
}
// Selections made from the keyboard (shift-arrows, ⌘A) deserve the same box. Typing in a
// box never does, whatever is selected elsewhere.
function keyReleased(ev: KeyboardEvent) {
  if (readAtom(standingReactions)) return;
  const target = eventSource(ev);
  if (takesLetters(target) || inChrome(target)) return;
  if (!pageWords(target) && !pageSelection()) return;
  if ((ev.shiftKey && CARET_KEYS.includes(ev.key)) || selectsAll(ev)) {
    rememberPassage();
    queueRaise(retainUserIntent());
  } else offerWords();
}

/** Whether a plain click is left to what it lands on, which a mark answers by opening its
 *  thread (annotations/comment-marks.js), or Design mode by commenting on the block.
 *  Unadorned authored content keeps the browser's native meaning.
 *
 *  A press that ends holding words it did not begin with took them, and is that
 *  selection's mouseup rather than a click on whatever lies under it. Asked of what this
 *  press changed rather than of how far the pointer travelled, since a double-click's
 *  second press and a shift-click's extension take words without moving it; and rather
 *  than of the selection alone, since a press inside words already selected, which opens
 *  the very mark the user just picked out, keeps them through its own mousedown. */
export function clicksPage(ev: MouseEvent) {
  if (drawModeStands() || !pageWords(eventSource(ev))) return false;
  const words = pageSelection();
  return !words || words.toString() === (presses.kept()?.words ?? "");
}

function letGoAtClick(ev: MouseEvent) {
  const press = presses.kept();
  if (!press || press.dragged || press.claimed || press.down?.defaultPrevented) return;
  if (!plainPress(ev) || ev.detail !== 1 || !clicksPage(ev)) return;
  const target = eventSource(ev);
  if (target && pageSelection() && !closestAcross(target, PRESSES))
    selectEnds([target, 0], [target, 0]);
}

// The box gets out of the way of a press away from it, whoever receives that press. A
// press on the visual it stands for keeps it, as does a stroke or a capture's drag, which
// go on into the draft it holds. A native modal owns its press, which goes by its own
// light dismissal, and the box behind it stays inert.
function pressedAway([origin]: EventTarget[]) {
  if (
    drawModeStands() ||
    pageModeStands(readAtom, "capture-area") ||
    nativeLayers().some((layer) => layer.kind === "modal")
  )
    return false;
  // The node pressed, not the widget host a shadow tree retargets it to; a release
  // outside the document can begin its path at window.
  const target = origin instanceof Element ? origin : null;
  const visual = target ? visualAt(target) : null;
  const anchor = boxAnchor(readAtom);
  const onIt =
    visual &&
    !anchor?.quote &&
    anchor?.element === visual.id &&
    anchor.part === visual.part?.id;
  return !onIt && !target?.closest(".lf-anchored-comment-box, .lf-react-surface");
}

/** The selection gesture and the press away from the box, for as long as a live page's
 *  root stands. */
export const selectionLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const registry = yield* AtomRegistry.AtomRegistry;
    // The box taking the user into its field ends the offer.
    yield* registered(() =>
      registry.subscribe(takingFocus, (takes) => takes && offered.set(null)),
    );
    coarsePointer.addEventListener("change", offerWords, { signal });
    document.addEventListener("pointerdown", pressed, { capture: true, signal });
    // The press over, however it ended, lets go of the words it selected; and a press on
    // the box's controls reads the live selection as it goes, since selectionchange may
    // have coalesced its focus collapse and a later passage meanwhile.
    yield* registered(() =>
      onPress(() => () => {
        const { action } = presses.kept() ?? {};
        return () => {
          selecting.set(null);
          if (action) selectionChanged();
        };
      }),
    );
    document.addEventListener("pointermove", moved, { signal });
    // The native touch event follows pointerdown and is the same selecting press: its
    // input generation is captured here, before handles can adjust it.
    document.addEventListener(
      "touchstart",
      (ev) => {
        if (selecting.peek()) selectFrom(eventSource(ev));
      },
      { signal },
    );
    document.addEventListener("pointerup", released, { signal });
    document.addEventListener("pointercancel", released, { signal });
    document.addEventListener("selectionchange", selectionChanged, { signal });
    document.addEventListener(
      "mousedown",
      (ev) => {
        const press = presses.kept();
        if (press) press.down = ev;
      },
      { capture: true, signal },
    );
    document.addEventListener("mouseup", mouseReleased, { signal });
    document.addEventListener("click", letGoAtClick, { signal });
    document.addEventListener("keyup", keyReleased, { signal });
    yield* registered(() => onPressAway(pressedAway, standDownBox));
  }),
);
