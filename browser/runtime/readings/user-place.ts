/* Where the user is in what scrolls, and the one hold that keeps them there across a
   change.

   The browser's scroll anchoring keeps the reader's place through every re-render: it
   picks a node on screen before the change, the first box the scroller shows in
   document order in both Chromium and Firefox, and after the change scrolls by however
   far content above that node moved it. Leaf adds no anchoring of its own to a render,
   and turns the browser's off only on a box while a motion slides it, since Firefox
   anchors on where a box is drawn (dial.js, response.css). A render
   helps it by keeping the nodes it doesn't change, since a
   node it replaces is an anchor lost: neither engine anchors again, so whatever grew
   above moves the reader by its full height (dom/dom-children.js, `setRenderedChildren`,
   for a message's words; the page's tree for a widget a revision edits inside). A
   revision restores the reader's landmark after anchoring as well (features/version.js), which
   also returns them where a patch moved what they read between scrollers or into a
   closed disclosure.

   Anchoring can't hold four places the user relies on, and one hold keeps each, once,
   after the change has drawn:
   - a control the user sets, such as a radio, as the page's own code scrolls the page or
     closes a section above it in answer (`holdSetting`, below);
   - a control under the user's hands below growth on screen, as an agent's turn
     arriving just above the reply box they type in, or an action joining Page Map
     just above the row they are on, which anchoring keeps still only where its anchor
     stands below the growth: a reading from outside the tab, or the surface that
     changes with no reading behind it, keeps it (`holdUserPlace`, below);
   - for a reader whose focus is scrolled away, the reading line, a quarter of the way
     down the window the page shows, where growth starts below the box anchoring holds
     and above the line, as an edit growing the first paragraph of the message whose
     second the user reads, with the reply box they wrote in scrolled away
     (`holdUserPlace`, `readingAt`);
   - a place the change hides, as Skim folds the paragraph being read, where the node
     standing for it takes its place: the paragraph's top, or the words read where
     the paragraph began above the window (`holdPlace`, which a module takes around
     such a change, as dial.js does).
   A reading draws in Effect UI's flushes: a thread's card draws the reading, decides
   what to show of it and draws again (records/thread/card.js). So the document root
   holds the user's place around each of its own Effect UI flushes from a reading's
   adoption until the frame pass's `nextRender` callback closes the window
   (`ReadingPlace`): the flush reads the place before it writes and keeps it once it
   has committed, a package's reader's parts among what it draws (annotations/thread-widgets.ts,
   `ThreadPart`). A callback registered after that one in the same frame pass draws
   outside the hold. The frame ends the reading's drawing, since everything a change causes draws before it (root
   AGENTS.md, "Responsiveness"), so a flush after it, as a lazy widget's code
   arriving, takes no hold, and a revision's takes one only on a surface that stands in
   the window, as Questions does. A scroll or focus that a change chooses inside the
   window stands, as a card landing the user on a message it shows or a seat bringing a
   folded thread's summary into view does: a hold keeps nothing once a scroll was chosen
   since, nor a focus that moved.
   A reader who focused nothing is anchoring's to keep, by the first block in view. A
   browser without anchoring, as Safari before 27, has no other keeper, so there the hold
   takes the page's reading line for every reader. Rejected where the browser anchors:
   holding that line for every reader, which kept a diff's line still
   as five rows joined above it but moved what it left alone: words
   above the line went out of view where anchoring kept them in it, and a drag
   selecting them ran on through the rows that joined; a pointer resting over a second
   column made that column's line the place and moved the first column's words; and a
   press inside an embedded frame, which the page hears nothing
   of, left the keep to move what it opened.
   `holdPlaceOf(node)` reads where `node` stands and returns the step that, once the
   change has drawn, scrolls it back there; `holdPlace(column, standIn)` does so for
   what stands at the reading line, or for what `standIn` names once the change hid,
   removed or rewrote it. The change itself scrolls nothing. A forced layout
   applies anchoring's correction first, so the hold pays only for what anchoring left.
   Each ends with its step, and a hold kept across tasks, as a reading's is, keeps
   nothing once a scroll was chosen since. Rejected: the hold inside every surface's
   focus hold, which had to guess whether each re-render answered the user's own input
   and whether each box followed its scroller's flow, and guessed wrong for a widget's
   own landing in a shadow tree and for Send in its editor. Rejected: one hold a
   module takes for the user's focus and their place both. A redraw holds focus once
   for each node it replaces and leaves the reader to anchoring, and a fold holds the
   place once. Around a diff's redraw, for a reader who focused nothing, the one hold
   kept the line at the reading line still as rows joined above it, which moved a
   line read higher in the window up by those rows, and it read layout once for
   every row whose control the redraw swapped. A
   revision takes no hold on the page: after its landmark restore, the hold put back what
   it read where it stood and undid the restore, and before it, the restore undid the
   hold.

   The user chose this over a keeper wrapped around every re-render,
   accepting that a re-render that replaces the very element they read can move them
   by what grew above it. Rejected: that keeper, which recorded every item on screen
   under the identity it was rendered with, handed the place to a replacement drawn
   under the same identity, preferred the item under the pointer or focus, and turned
   anchoring off while it held a change spanning tasks, which three surfaces wrapped
   every render in, for a 400-line module and its corrections of the browser's own.

   The module also owns the one rule for where the user is: focus until they scroll it
   out of sight (`focusPlace`), else what is on screen
   (reading-place.js, `pageReadingBlock`). A key pressed while focus is not where they
   are lets go of it first (panel/page-keys/controller.js), so every key acts from what they
   see, and a revision reading where they are asks the same (reading-place.js,
   `capturePlace`; features/version.js). */
import {
  seenAtRest,
  clippedPlace,
  inFront,
  layoutWindow,
  placeBox,
  placeHolder,
  scrollContainer,
  seenRect,
  showsContents,
  shownWindow,
  stuckBox,
  whenChanges,
} from "../dom/geometry.js";
import {
  chosenSince,
  pageScroller,
  placeKept,
  scrollChoices,
  steeredSince,
} from "../dom/scrolling.js";
import { followingItsEnd } from "./bounds.js";
import {
  carriersOf,
  edgeAt,
  returnTo,
  scrollChainOf,
  scrollersOf,
} from "./scroll-containers.js";
import { hostIn, isWithin, upFrom } from "../lib/composed-tree.js";
import {
  closestAcross,
  innermostAt,
  isHTML,
  isText,
  renderedParent,
} from "../shared/shadow-tree.js";
import { WEBKIT } from "../shared/webkit.js";
import { isAuthoredNode, inChrome } from "../base/ui-marks.js";
import { userCaret } from "../dom/native-selection.js";
import { focused, onLocationChange } from "../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { flushSubscription } from "./authored-tree.js";
import { runtimeAtoms } from "../state/context.js";
import { pageSourceAtom } from "../state/page-source.js";
import { focusBox, pressAt, PRESS_FACE } from "../dom/focus-box.js";
import { typesText } from "../dom/focus-targets.js";
import { onUserInput } from "../dom/user-inputs.js";
import { PRESSES, SETTINGS } from "../dom/control-selectors.js";
import { browserScrolls, finishGlides, watchScrolls } from "../dom/arrivals.js";
import { pointerAt, pointerRestsAt } from "../base/pointer.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { scrollLimit } from "../shared/scroll-range.js";
import { SetByLeaf } from "../shared/widget-events.js";

// The box a control stands at, where a rule names one, as a hidden stand-in stands where
// what it stands for is (features/aria-details-host.js). The first rule matching the node that
// names a box decides.
const standing: (readonly [string, (node: Element) => Element | null])[] = [];
export const standsAt = (selector: string, at: (node: Element) => Element | null) =>
  void standing.push([selector, at]);
const boxStoodAt = (node: Element) => {
  for (const [selector, at] of standing) {
    const box = node.matches(selector) ? at(node) : null;
    if (box) return box;
  }
  return null;
};

const focusedNode = () => {
  const node = focused(readAtom);
  return node === document.body ? null : node;
};
/** Where the user is: on the control holding focus, until they scroll it out of their
 *  sight. They are then reading something else, though the control keeps focus, so a key
 *  they press there lets go of it first, and scrolling back to it doesn't make it theirs
 *  again until they click or Tab there: the user chose this. A control that a page's
 *  script, a change of layout or a screen reader took out of sight is still where they
 *  are, since they went nowhere: a screen reader puts each control it reads at the
 *  window's top edge, where a stuck bar can cover it. */
export const focusPlace = () =>
  steeredSince(readAtom(scrollsAtFocus.atom)) ? focusInSight() : focusedNode();
/** The control holding focus while it, or the box it stands at, is in the user's sight.
 *  One in a stuck box, as the floating panel's row is, is in front of them, though it
 *  rides along with every scroll and marks no place in what it stands over
 *  (dom/geometry.js, `stuckBox`). Its box is asked of what clips it out to that stuck
 *  box, then of the window and the chrome, since a sticky header reads as under the slot
 *  it stands in itself (`seenRect`, `headerInset`). The chrome is read where it comes to
 *  rest, as the visibility check allows for opening panels. A row scrolled out of a list
 *  of Leaf's own chrome, such as Threads, counts while the list shows: its arrows move on
 *  from that row into view, so it is the list that must leave the screen. */
export function focusInSight(node = focusedNode()) {
  if (!node) return null;
  const box = boxStoodAt(node);
  if (box && seenAtRest(box)) return node;
  const [list] = scrollersOf(node);
  const shown = list && list !== pageScroller && inChrome(list) ? list : node;
  if (seenAtRest(shown)) return node;
  const stuck = stuckBox(node);
  const left =
    stuck &&
    clippedPlace(node, new Map(), undefined, renderedParent(stuck) ?? undefined);
  // The walk stops short of the window, and `inFront` cuts only its top and foot.
  return left &&
    left.left < layoutWindow().right &&
    left.right > 0 &&
    inFront(left, node, true)
    ? node
    : null;
}
// Whether the user has scrolled `box` since focus last named the place. The browser's
// scroll to a field that focus lands on off screen counts too, until they type there.
const scrollsAtFocus = createStateAtom(0);
export const scrolledSinceFocus = (box: Element) =>
  browserScrolls(box) || chosenSince(box, readAtom(scrollsAtFocus.atom));
// Where focus stood as the pointer last named a place by moving, pressing or wheeling
// over it, with how many scrolls had been chosen by then, or undefined once a key has named
// the one focus is on. A key at focus the user has scrolled away from names nothing, so the
// column they last pointed at stays theirs for the let-go it starts with
// (readings/reading-place.js, `readingBlock`).
type Pointed = { focus: WeakRef<Element>; scrolls: number };
const pointed = createStateAtom<Pointed | undefined>(undefined);
const pointing = () => {
  const over = readAtom(pointed.atom);
  const at = focused(readAtom);
  return !over || (at !== over.focus.deref() && at !== document.body) ? null : over;
};
/** Which input last named the place a reflow keeps still: focus, once it has moved since
 *  the pointer did. */
export const recentPlaceInput = () => (pointing() ? "pointer" : "focus");
/** Where the user points while that names their place: null once focus has named one, or
 *  once they have scrolled anything under a pointer that stayed where it was. */
export const pointsInPage = () => {
  const over = pointing();
  return over && !steeredSince(over.scrolls) ? pointerRestsAt() : null;
};
/** Hears what names the user's place, and what they set on the page, for as long as the
 *  root stands. */
export const placeInputLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const registry = yield* AtomRegistry.AtomRegistry;
    const read: AtomRead = (atom) => registry.get(atom);
    yield* Atom.mount(outOfSight);
    const point = (event: MouseEvent) => {
      const { x, y } = pointerAt();
      // WebKit sends a move where the pointer already stands as a scroll or a layout
      // passes under it. The window hears a move before `pointerAt` takes its position.
      if (event.type !== "pointermove" || event.clientX !== x || event.clientY !== y)
        pointed.set({
          focus: new WeakRef(focused(read) ?? document.body),
          scrolls: scrollChoices(),
        });
    };
    const capture = { capture: true, passive: true, signal };
    for (const type of ["pointerdown", "pointermove", "wheel"] as const)
      window.addEventListener(type, point, capture);
    // A control the user sets stays where they pressed it, whatever the page's own code
    // does in answer (`holdSetting`): `scrollIntoView` and `focus` can scroll every box
    // around their target, the page included, even from inside an embedded frame, and a
    // section closing above the control carries it up with nothing scrolled at all. The
    // user's click decides, so a radio the page's code picks for a Next button holds
    // nothing, though its `input` is trusted; a range or a select, which a key turns with
    // no click, is heard by its `input`. A widget keeps the place around the controls it
    // draws, which can be another: a depth dial keeps the line the user reads instead.
    let endHold: (() => void) | null = null;
    const hold = (control: Element | null) => {
      endHold = holdSetting(control, () => {
        endHold = null;
      });
    };
    const set = (event: Event) => {
      const at = event.composedPath()[0];
      if (endHold || !(at instanceof Element)) return;
      if (event instanceof SetByLeaf) return hold(null);
      if (!event.isTrusted) return;
      const settings =
        event.type === "click" ? SETTINGS : "input[type='range'], select";
      const press = pressAt(at);
      if (press?.control?.matches(settings) && isAuthoredNode(press.box))
        hold(focusBox(press.box) ?? press.box);
    };
    for (const type of ["click", "input"]) window.addEventListener(type, set, capture);
    yield* Effect.addFinalizer(() => Effect.sync(() => endHold?.()));
    const named = () => scrollsAtFocus.set(scrollChoices());
    window.addEventListener(
      "keydown",
      (event) => {
        const at = focused(read);
        // A field the user types in is theirs whatever it takes to see it, so a letter
        // reads none of the page's geometry. Any other key reads the place where a scroll
        // under way will land.
        if (at === document.body) return;
        if (!typesText(at) || event.key === "Tab") {
          finishGlides();
          if (!focusPlace()) return;
        }
        pointed.set(undefined);
        named();
      },
      capture,
    );
    yield* Effect.acquireRelease(
      Effect.sync(() => onLocationChange((node) => node && named())),
      (stop) => Effect.sync(stop),
    );
  }),
);
// The focused node while `focusPlace` judges it out of the user's sight. A scroll can
// take the control out of sight or bring it back, which changes where `c` goes and
// whether the comment box waits beside the control
// (annotations/composing/comment-destination.js, `focusedPlace`), with no focus move to
// paint it. So the node focus stands on is watched while it stands there
// (`whenChanges`): judged first in the frame after focus reaches it, which a script's
// scroll bringing it into view precedes, then in each frame that takes it out of sight
// or brings it back, while the scroll still moves, as a trackpad's momentum carries the
// control back in, and the page painted. The watch and its judgement go as focus leaves
// the node, a node the page removes from under focus included. It stays mounted, so the
// watch runs while no reading follows it.
const outOfSight: Atom.Atom<Element | null> = Atom.make((get) => {
  const node = focused(get);
  if (node && node !== document.body)
    get.addFinalizer(
      whenChanges(
        () => focusPlace() === node,
        (seen) => Atom.batch(() => get.setSelf(seen ? null : node)),
        [node],
      ),
    );
  return null;
});
/** Whether `node`, focused, is out of the user's sight (`focusPlace`), read through
 *  `get`, which reads the judgement and no geometry. A node focus reached since the
 *  last judgement counts as in sight, as focus placed where the user is does. */
export const focusOutOfSight = (get: AtomRead, node: Element) =>
  get(outOfSight) === node;

// How far down the window the page shows (dom/geometry.js, `shownWindow`) the reader is
// taken to read where nothing they hold marks their place.
const READING_LINE = 0.25;
export const readingLine = () => {
  const window = shownWindow();
  return window.top + (window.bottom - window.top) * READING_LINE;
};

// What stands at `line`, the reading line by default, in the middle of `column`'s span
// across the window:
// a range over the letter of the words nearest the line, so a gap between two
// paragraphs names one of them, else the element drawn there. The words, not the block
// holding them: anchoring holds words inside a tall block that grows above them, and
// the block's top moves by what grew. Leaf's chrome over the line names nothing, and
// neither does a box stuck over the page, which rides along with every scroll
// (dom/geometry.js, `stuckBox`).
export function readingAt(
  column: Element,
  line: number = readingLine(),
): Range | Element | null {
  const window = shownWindow();
  const box = column.getBoundingClientRect();
  const left = Math.max(box.left, window.left);
  const right = Math.min(box.right, window.right);
  if (right <= left) return null;
  const x = (left + right) / 2;
  // The document answers for words in a shadow tree with their host, which can be a
  // tall block whose top moves by what grows above them, so each open tree under the
  // line is asked for its own, as anchoring reaches into them.
  const shadowRoots: ShadowRoot[] = [];
  let reading: Range | Element | null = document.elementFromPoint(x, line);
  while (reading?.shadowRoot) {
    shadowRoots.push(reading.shadowRoot);
    const inner = reading.shadowRoot.elementFromPoint(x, line);
    if (!inner || inner === reading) break;
    reading = inner;
  }
  const caret = document.caretPositionFromPoint?.(x, line, { shadowRoots });
  const text = caret?.offsetNode;
  if (caret && text instanceof Text && text.length) {
    const at = Math.min(caret.offset, text.length - 1);
    reading = document.createRange();
    reading.setStart(text, at);
    reading.setEnd(text, at + 1);
  }
  const holder = reading && placeHolder(reading);
  return holder && !inChrome(holder) && !stuckBox(holder) ? reading : null;
}

// Put `held`'s top at `top` (scroll-containers.js, `returnTo`), and say whether that
// moved anything.
function returnPlace(held: Element | Range, top: number) {
  const boxes = [...scrollersOf(held)].map((box) => ({
    box,
    was: box.scrollTop,
  }));
  returnTo(held, "top", top);
  const moved = boxes.filter(({ box, was }) => box.scrollTop !== was);
  // A place the reader had, not one they chose (dom/scrolling.js, `placeKept`).
  placeKept(...moved.map(({ box }) => box));
  return moved.length > 0;
}
// Whether a change left `box` in the page and drawn with what it holds. A node folded
// until found holds nothing, whether it is the folded block or a box inside it
// (dom/geometry.js, `showsContents`).
const stillDrawn = (box: Element | null | undefined) =>
  Boolean(box?.isConnected && showsContents(box));

// Whether the words a range was made over are still the ones it holds, and drawn:
// words a change rewrote left the range, which the browser moved to their parent, and
// words it hid have no box, though every box around them may still draw, as when the
// change hides an element that has no box of its own. An element holds no words to
// lose.
const keepsWords = (node: Element | Range) => {
  if (!(node instanceof Range)) return () => true;
  const words = node.startContainer;
  return () => node.startContainer === words && node.getClientRects().length > 0;
};

// Read where `node`, an element or words a range holds (`readingAt`), stands and
// return the step that, once a change has drawn, scrolls it back there. A node the
// change hid, removed or rewrote holds nothing. The step says whether it moved
// anything.
export function holdPlaceOf(node: Element | Range | null | undefined) {
  const holder = node && placeHolder(node);
  if (!node || !holder) return () => false;
  const kept = keepsWords(node);
  const top = edgeAt(node, "top");
  // A header that sticks to the window's top stops there when what stood above it goes,
  // so where the change left it stuck higher, what holds it says how far it moved.
  const around = node instanceof Element ? renderedParent(node) : null;
  const from = around && edgeAt(around, "top");
  return () => {
    if (!kept() || !stillDrawn(holder)) return false;
    const lifted = edgeAt(node, "top") < top && stuckBox(holder);
    if (lifted && around && from !== null && returnPlace(around, from)) return true;
    return returnPlace(node, top);
  };
}

// The hold a module takes around a change of its own that hides what the reader reads,
// as a fold does. It reads what stands at the reading line in `column` (`readingAt`)
// and where each box drawn around it began, and its step puts those words back where
// they stood. Where the change hid, removed or rewrote them, `standIn` names the node
// that stands for them, as Skim's gist stands for the paragraph it folds. That node
// lands where the outermost box the change hid began, so a gist's first line stands
// where its paragraph's first line stood. A box that began above the window would take
// the stand-in out of sight with its top, so there the stand-in lands where the words
// stood, as it does for words rewritten in a box the change left drawn. Where `standIn`
// names nothing, the nearest box around the words that the change left drawn goes back
// where it began, as a disclosure the change closed over the words does, unless it
// began above the window: the change may have taken what lay between its top and the
// reader. `standIn` is asked of the element that held the words, or, for words a
// widget drew in its own tree, of what stands for them in `column`'s tree, the widget.
// The host can flush its layout in `beforeRestore` once the hold has a place to return to.
export function holdPlace(
  column: Element,
  standIn?: (node: Element) => Element | null | undefined,
  beforeRestore?: () => void,
) {
  const reading = readingAt(column);
  const holder = reading && placeHolder(reading);
  if (!reading || !holder) return () => false;
  const kept = keepsWords(reading);
  const read = edgeAt(reading, "top");
  const shown = shownWindow().top;
  const asked = hostIn(holder, column.getRootNode()) ?? holder;
  // A box with no box of its own, as one that is `display: contents`, began nowhere.
  const around: { box: Element; top: number }[] = [];
  for (let box = holder as Element | null; box; box = upFrom(box))
    if (stillDrawn(box)) around.push({ box, top: edgeAt(box, "top") });
  const restore = (target: Element | Range, top: number) => {
    beforeRestore?.();
    return returnPlace(target, top);
  };
  return () => {
    const left = around.findIndex(({ box }) => stillDrawn(box));
    if (left === 0 && kept()) return restore(reading, read);
    // The outermost box the change hid, where it hid one, and the nearest it left.
    const hid = around[left - 1];
    const stays = around[left];
    const named = standIn?.(asked);
    if (named?.isConnected)
      return restore(named, hid && hid.top >= shown ? hid.top : read);
    return stays && stays.top >= shown ? restore(stays.box, stays.top) : false;
  };
}

// The user's place across a change that arrives from outside the tab, a reading the
// server took with the agent's news in it, which the document's root keeps around its
// flushes (`ReadingPlace`), or across a change a surface makes with no reading behind it,
// as a thread's held news releasing (records/thread/deferred-updates.js), or Page Map drawing an
// entry a widget's own work added, around that draw (panel/page-map-dialog.js,
// `HoldPlace`). The place is what the user last named: the control under a resting
// pointer, which rests on nothing once it has left the window (base/pointer.js), or the
// control holding focus, whichever input came last, and then the other
// (`recentPlaceInput`). A field the user types in comes first wherever the pointer rests,
// since typing may grow a field but never moves it (browser/AGENTS.md), and the pointer
// names a control a press acts on or a question, never the page's background
// (dom/control-selectors.js, `PRESSES`), or, on Leaf's own surfaces, the box a click
// there would focus, as a question card is for the words on it (`underPointer`). Either
// names a place while any of it is shown and it rides in a scroller, not stuck there, as
// a Page Map row or a message in a margin card's transcript does, and a search field in
// a dialog's fixed head does not. A container the user is on, as a thread they sent from
// is, names the words a click left the caret in (`caretPlace`), else its own head
// (`placeOf`), so an answer joining below moves nothing above the answer. It comes before
// a pointer resting on something in it, as one left where Send was. A user whose focus is
// scrolled away reads something else, so what stands at the reading line in its column
// comes last (`readingAt`). The keep puts back the first of these the change moved, so a pointer
// resting on a rail of its own, which nothing here moves, leaves the reading line to be
// kept; a place the change left still keeps the scroller it rides in, so a later one
// there, below news that joined between them, moves nothing. An action joining above a
// place inside the window, past the first box anchoring holds, would push it down. Read
// once the change has drawn, a box Leaf positions, as Send in its editor or a diff
// line's Comment, stands where its own layout put it, and is kept like any other. A
// control the change replaced, or one focus left, has nothing to keep.
//
// The keep yields to any scroll since the reading in a box whose scroll moves the
// place, the page included for a place in a box Leaf anchors to its words
// (`carriersOf`): a scroll the user or a landing chose and ended (dom/scrolling.js,
// `chosenSince`), one still under way, as a wheel's or a walk's glide is, or one the
// browser has yet to start for the reader's input (dom/arrivals.js, `browserScrolls`), so
// it never overrides a scroll under way. A scroll in another box leaves the place to be
// kept: a landing in another pane made the keep give up a focused control the change
// then moved. It yields
// to the user's own act since too, a press or a key anywhere but in the field held
// (dom/user-inputs.js, `onUserInput`), whose result is its own to place: a disclosure the user
// opened while a diff waited on its syntax grammar moved 140px when the keep put the
// line read back. Words typed into the field held
// grow it where it stands, and leave it kept; focus leaving a place it named leaves
// nothing of that place to keep. The user's own gesture draws its result in its own task and
// places it there, so nothing here holds against it. Where the boxes scrolling the
// place can't take all of a move, as on a page shorter than its window, it moves by the
// rest.
//
// The box a named control stands for, where it names a place: shown, riding in a
// scroller and not stuck there. A container whose head is out of sight names the first
// words of it that show, since what grew above them moved its head. Null where it names
// none.
const placeOf = (node: Element | null | undefined): Element | Range | null => {
  if (!node || node === document.body) return null;
  const box = boxStoodAt(node);
  const place = box && seenRect(box, new Map()) ? box : node;
  const seen = seenRect(place, new Map());
  if (!seen) return null;
  const [scroller] = scrollersOf(place);
  if (!scroller || stuckBox(place, scroller)) return null;
  const headless = !place.matches(PRESSES) && seen.top > placeBox(place).top + 1;
  return (headless && readingAt(place, seen.top + 1)) || place;
};
// The caret a click on a focused container's words left (`userCaret`), where it
// stands in their text, else null: a message the user clicked in a thread, or an age or
// a formula in it, whose words a shadow root draws. A text box's own words are in a
// closed tree, so a caret left there is none of the container's.
const caretWords = (node: Element) => {
  const at = userCaret();
  return at && isText(at.node) && at.node.length && isWithin(at.node, node) ? at : null;
};
// Where the user on `node` stands: on the words a click there left the caret in, else on
// `node` itself.
export const standingAt = (node: Element): Element => caretWords(node)?.element ?? node;
// The caret a click on a focused container's words leaves (`caretWords`), where it lies
// in what the container shows: the letter after it, which the keep holds as it holds
// words at the reading line, so the message stays as a message above it grows or an
// answer joins below it, and the box moves.
const caretPlace = (node: Element): Range | null => {
  const caret = caretWords(node)?.letter;
  if (!caret) return null;
  const holder = placeHolder(caret);
  if (!holder || !seenRect(caret, new Map())) return null;
  const [scroller] = scrollersOf(caret);
  return scroller && !stuckBox(holder, scroller) ? caret : null;
};
// The control under a resting pointer, as the browser hit-tests it: on the page, or on a
// surface of Leaf's over it, such as Questions' cards in the floating panel. A mouse that
// left the window, or a finger that lifted, stands at no point in it (base/pointer.js),
// where the hit test finds nothing, and whether the user sees the control is
// `placeOf`'s to answer. On Leaf's own surfaces the pointer also names the box a click
// there would focus, so a card read with the pointer resting on its words is kept as
// the card focus is on would be. On the page it names a control, by the whole box that takes
// its press, as an option of a question does for its mark, and nothing else: a block under
// the pointer in a second column would otherwise hold that column and move the words read
// in the first.
export const underPointer = () => {
  const { x, y } = pointerRestsAt();
  const hit = document.elementFromPoint(x, y);
  const boxes = [PRESSES, PRESS_FACE];
  if (inChrome(hit)) boxes.push("[tabindex]");
  const control = hit?.closest(boxes.join()) ?? null;
  const face = control && focusBox(control);
  return face?.matches(PRESS_FACE) ? face : control;
};
/** Whether the resting pointer stands on `node`: on it, on a part of it or on its label.
 *  Unlike `:hover`, which a phone leaves on what a finger last tapped, it ends once a
 *  finger scrolls. */
export const pointsAt = (node: Element) => {
  const { x, y } = pointerAt();
  const at = innermostAt(document.elementFromPoint(x, y), x, y);
  if (!at) return false;
  const label = closestAcross(at, "label");
  return isWithin(at, node) || (isHTML(label, "label") && label.control === node);
};
// Whether no scroll of the page moves `place`, as none moves the floating panel.
const standsInWindow = (place: Element | Range) =>
  ![...carriersOf(place)].includes(pageScroller);
export function holdUserPlace(holds: (place: Element | Range) => boolean = () => true) {
  const on = focusedNode();
  // A press on a log's words focuses the box that scrolls it in Chromium. The user is
  // then on the log, which follows its end while they stand there (bounds.js).
  const node = on && followingItsEnd(on) ? null : on;
  const pointer = underPointer();
  const first =
    recentPlaceInput() === "pointer" &&
    !typesText(node) &&
    !(node && isWithin(pointer, node));
  const named = first ? [pointer, node] : [node, pointer];
  const field = typesText(node) ? node : null;
  const places: { place: Element | Range; focus: boolean }[] = [];
  for (const candidate of named) {
    const place =
      (candidate === node && node && !field ? caretPlace(node) : null) ??
      placeOf(candidate);
    if (place && holds(place) && !places.some((each) => each.place === place))
      places.push({ place, focus: candidate === node });
  }
  const readIn = (column: Element) => {
    const reading = readingAt(column);
    if (reading && holds(reading)) places.push({ place: reading, focus: false });
  };
  if (node && !places.some(({ focus }) => focus)) readIn(node);
  if (!CSS.supports("overflow-anchor: auto")) readIn(document.body);
  if (!places.length) return () => {};
  const choices = scrollChoices();
  let acted = false;
  const unwatch = onUserInput((event) => {
    if (event.type === "pointerdown" || event.type === "touchstart") acted = true;
    else if (event.type === "keydown" && !(field && focused(readAtom) === field))
      acted = true;
  });
  const held = places.map(({ place, focus }) => ({
    place,
    focus,
    hold: holdPlaceOf(place),
  }));
  return () => {
    unwatch();
    if (acted) return;
    const still = new Set();
    for (const { place, focus, hold } of held) {
      const carriers = [...carriersOf(place)];
      if (carriers.some((box) => browserScrolls(box) || chosenSince(box, choices)))
        return;
      const [scroller] = scrollersOf(place);
      if ((focus && focusedNode() !== node) || still.has(scroller)) continue;
      if (hold()) return;
      still.add(scroller);
    }
  };
}

// What the user reads while they set what a stuck bar holds: the outermost box around the
// reading line that begins in the window, so a preview laid out anew shows from where it
// began, or the words on that line where every box around them began above it.
const readingBegins = () => {
  const reading = readingAt(document.body);
  const { top } = shownWindow();
  let begins = reading;
  for (
    let box = reading && placeHolder(reading);
    box && box !== document.body;
    box = upFrom(box)
  )
    if (stillDrawn(box) && edgeAt(box, "top") >= top) begins = box;
  return begins;
};

// How long after a press first draws the page's code may still answer it by scrolling:
// Firefox starts a smooth scroll some frames later, and code may wait on a message or a
// short request. Short, since the page hears a wheel over an embedded frame, or a drag of
// Firefox's scrollbar, only as a scroll, which the hold would undo.
const ANSWER_MS = 300;
// Keeps `control`, which the user is setting, where it stands on screen until `ANSWER_MS`
// have passed, the user acts again, or Leaf or a change of the address's fragment takes
// them somewhere. Where no scroll of the page moves the control, as in a stuck bar, or Leaf
// set it for them (lib/widget-events.js, `tellSet`), what the user reads is kept too
// (`readingBegins`). The return ends the hold. Null where nothing is held.
function holdSetting(control: Element | null, ended: () => void) {
  const rides = placeOf(control);
  const stuck = () => !rides || Boolean(stuckBox(control!));
  // A box the page's CSS makes scroll, or clips so that only code scrolls it, goes where
  // the page's code scrolls it, so the box is what stays (reading-regions.js). A box with
  // nowhere to go down, as a wrapper clipping only its width, carries nothing.
  const goesDown = (box: Element) => scrollContainer(box) && scrollLimit(box) > 0;
  const keeps = (at: Element | Range | null) => {
    let place = at;
    const boxes = [...scrollersOf(at)];
    for (const box of at ? scrollChainOf(placeHolder(at), goesDown) : []) {
      if (box === boxes[0]) break;
      place = box;
    }
    // Each region takes back its own scroll, outermost first: it holds the next one in,
    // and the innermost holds the place.
    const holds = [place, ...boxes.slice(0, -1)].map(holdPlaceOf).reverse();
    return { boxes, hold: () => holds.forEach((hold) => hold()) };
  };
  const [set, read] = [keeps(rides), keeps(stuck() ? readingBegins() : null)];
  const boxes = [...set.boxes, ...read.boxes];
  if (!boxes.length || boxes.some(browserScrolls)) return null;
  const choices = scrollChoices();
  const { hash } = location;
  let keeping = false;
  const keep = () => {
    keeping = true;
    if (location.hash !== hash || steeredSince(choices)) end();
    else {
      set.hold();
      if (stuck()) {
        read.hold();
        // That can bring up the page's end, and the bar with it.
        if (!stuck()) set.hold();
      }
    }
    keeping = false;
  };
  // A control under the press outranks the words that version continuity puts back as
  // the layout shifts, so the hold answers Leaf's own scrolls too. It waits for the code
  // that scrolled to end, since a landing says only then that it took the user somewhere.
  const unwatch = watchScrolls((box) => {
    if (keeping || !box || !boxes.includes(box)) return;
    if (!set.boxes.includes(box) && !browserScrolls(box)) return;
    keeping = true;
    queueMicrotask(keep);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  // Each step of a drag along a slider draws anew.
  const drawn = () => {
    cancelRender(frame);
    clearTimeout(timer);
    frame = nextRender(() => {
      timer = setTimeout(end, ANSWER_MS);
      keep();
    });
  };
  drawn();
  const unhear = onUserInput(({ type }) => (type === "input" ? drawn() : end()));
  const end = () => {
    unwatch();
    unhear();
    cancelRender(frame);
    clearTimeout(timer);
    ended();
  };
  return end;
}

/** The document root's hold on the user's place across what Effect UI draws of a
 *  reading (the header): around each flush from the reading's adoption to the frame it
 *  draws in. A revision's place on the page is version continuity's to keep
 *  (features/version-continuity.js), which leaves a surface that stands in the window,
 *  as Questions does, to the hold: an answer the pointer rests on there stays under it
 *  as the revision adds another above. */
export const ReadingPlace = flushSubscription(
  "leaf/ReadingPlace",
  (registry) => {
    let frame: number | null = null;
    let holds: typeof standsInWindow | undefined;
    let keep: (() => void) | null = null;
    // Safari holds the reader's words still from a place it notes before a layout, except a
    // layout it runs inside a style update, as an answer's can be. So there a reading gets a
    // layout of its own before it draws, which notes the place, and one after, which
    // brings the page back to it. Changing the live region's width, which nobody sees,
    // makes each.
    const layOut = () => {
      if (!WEBKIT) return;
      const said = document.querySelector<HTMLElement>("body > .lf-chrome > .lf-live");
      if (!said) return;
      said.style.width = said.style.width ? "" : "2px";
      void said.offsetWidth;
    };
    const open = (which?: typeof standsInWindow) => {
      if (which || frame === null) holds = which;
      if (frame !== null) return;
      layOut();
      frame = nextRender(() => {
        frame = null;
        layOut();
      });
    };
    // Heard as the reading is adopted, since one that draws nothing would otherwise leave
    // the window to open at the user's next press.
    const deafen = registry.subscribe(runtimeAtoms.state, () => open());
    return {
      before: (revising) => {
        if (revising) open(standsInWindow);
        keep = frame === null ? null : holdUserPlace(holds);
      },
      after: () => {
        keep?.();
        keep = null;
      },
      // Ending mid-draw runs the pending keep only to let go of the hold.
      dispose: () => {
        deafen();
        cancelRender(frame);
        keep?.();
      },
    };
  },
  pageSourceAtom,
);
