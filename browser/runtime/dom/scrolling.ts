/* Scroll positions, and whose each one is.

   A box stands where the reader chose, or where layout put it. The reader chooses with
   a wheel, a key or a scrollbar, through a Leaf landing (readings/landing-scroll.js), and through
   the browser's own navigation, such as find-in-page opening a closed disclosure onto
   its match. Layout puts a box where a clamp leaves it as content shrinks, where scroll
   anchoring adjusts it, and at the offset it kept while it did not scroll. Continuity's
   shift restore (features/version-continuity.js) undoes only layout's moves, so it asks which boxes the
   reader has chosen for since its reading (`chosenSince`).

   A scroll sequence ends with `scrollend`, whoever started it, and Chromium, Firefox and
   WebKit also end one at once where layout moves the box, by anchoring or a clamp, one
   sequence for each move (measured in Chromium 156, Firefox 157 and WebKit 27). So a
   sequence of several scroll events is a glide someone drove, and a single move is a
   choice unless layout explains it: the box's extent changed while it moved
   (`watchLayout`). A script's jump in the frame of a layout change therefore reads as
   layout's, and the reader's input aimed at the box, which continuity records itself
   (features/version-continuity.js, `inputSince`), settles those. The browser's travel into hidden content,
   as find-in-page opening a fold onto its match, fires `beforematch` first, so its end
   is a choice whatever the opening did to the layout. Opening a closed `<details>`
   fires none, so a disclosure that opens without its summary's click marks the same
   travel, for its own box and those inside it. An end that leaves the box where
   its last one did, as Firefox sends after a layout move, chose nothing. A place
   keeper's write returns the reader to a place they already had (readings/reading-place.js,
   `restorePlace`; readings/user-place.js, `returnPlace`; continuity's move of the page with its
   band), so it says where it left each box (`placeKept`), and a sequence ending there
   is the keeper's. An explicit landing counts from its start (`startScroll`), even
   when instant, since layout it caused can be announced before its sequence ends.
   A sequence can end frames after its last `scroll` event, as WebKit's do, so
   continuity takes a reading at the end too. As in arrivals.js, this
   reads the document's own scrollers, not those inside a shadow root. */

import { createStateAtom } from "../base/state-atom.js";
import { nextFrame, sizeObserver } from "../lib/frame-pass.js";
import {
  browserScrolls,
  glideGoal,
  glideTo,
  readerScrolls,
  scrollDrawn,
  setScroll,
  startReaderScroll,
  stopWhereItStands,
  watchOwner,
  watchScrollEnds,
  wheelAxis,
} from "./arrivals.js";
import { CONTROLS, LINKS, PLAIN_PRESSES, RADIOS } from "./control-selectors.js";
import { onPress } from "./press.js";
import { onUserInput } from "./user-inputs.js";
import { DISCLOSURE } from "./keyboard/text-entry.js";
import { motionPlays } from "./motion.js";
import { inlineStyle } from "../lib/keeps.js";
import { builtIn, skipped } from "../lib/shadow-tree.js";
import { portHeight } from "../lib/scroll-range.js";

// The browser's document scrollport. Keeping the platform's root as the one page
// scroller lets fragment links, history restoration, wheel/touch input, and browser UI
// all describe the same reading position. The chrome's views still own their nested
// scrollports; scrollerFor is the shared answer when a caller may stand in either.
const nativeScroller = document.scrollingElement;
if (!(nativeScroller instanceof HTMLElement))
  throw new Error("Leaf requires an active HTML document scrollport");
export const pageScroller = nativeScroller;

// The boxes whose sequence under way Leaf started
// (`startScroll`), how many Leaf has started in each, and the boxes whose latest scroll
// followed one of the keys the browser scrolls with, which Leaf leaves to it
// (panel/reading-steps.js), rather than a hand (`afterBrowserScroll`). Only the inputs that set
// the browser scrolling decide which: a pointer, a wheel or a touch, or one of those
// keys. Any other key, such as Leaf's `d`, leaves that as it was, so a `d` pressed during
// PageDown leaves PageDown's scroll a key's, and a second `d` waits too.
const started = new WeakSet<Element>();
const starts = new WeakMap<Element, number>();
const keyScrolled = new WeakSet<Element>();
const SCROLL_KEYS = new Set([
  " ",
  "PageDown",
  "PageUp",
  "ArrowDown",
  "ArrowUp",
  "Home",
  "End",
]);
let scrollKeyLast = false;
/** Hears each of the user's inputs for which kind set the browser scrolling last, from
 *  the page's reader of the inputs it scrolls for (readings/scroll-containers.js,
 *  `scrollAimLayer`), ahead of its aim. */
export function trackScrollKey(event: Event) {
  if (event instanceof KeyboardEvent) {
    if (SCROLL_KEYS.has(event.key)) scrollKeyLast = true;
  } else scrollKeyLast = false;
}
// Whether the browser scrolls for `event`: a wheel, or one of its scroll keys pressed
// where focus rests on no control that takes that key. A control takes keys of its own,
// as Space presses a button and an arrow picks a radio or moves a caret, and a finger
// landing may be a tap (`fingerWheel` says when it scrolls), so none of those says a
// scroll will follow; read as one, Space on a button or a tap on one made a keep holding
// the reader's place across what it changed stand down.
// A link takes Enter alone, a plain press Enter and Space, and a radio its arrows
// (control-selectors.js, `LINKS`, `PLAIN_PRESSES`, `RADIOS`), so the browser scrolls
// for the rest pressed on one: read as no scroll, PageUp on a link, a radio or a
// button, or an arrow on a button, in a log entries stream into was left to the log's
// keeper, whose writes cancelled it in Firefox.
export const scrollsFor = (event: Event) => {
  if (event.type === "wheel") return true;
  if (!(event instanceof KeyboardEvent) || !SCROLL_KEYS.has(event.key)) return false;
  const [at] = event.composedPath();
  const control = at instanceof Element ? at.closest(CONTROLS) : null;
  if (!control || control.matches(LINKS)) return true;
  if (event.key === " ") return false;
  return control.matches(
    event.key.startsWith("Arrow") ? PLAIN_PRESSES : `${PLAIN_PRESSES}, ${RADIOS}`,
  );
};
// The least a finger travels before a browser scrolls with it: 10px on iOS, and 15px in
// Chromium, which sends the page no move short of that.
const FINGER_SLOP = 10;
let finger: { x: number; y: number } | null = null;
/** The wheel that scrolls as one finger's travel does, each time it has gone
 *  `FINGER_SLOP` from where it landed or last answered. Null for a tap that slides less,
 *  and for two fingers, which pinch. A browser can start a finger's scroll later than a
 *  sequence waits for one (arrivals.js, `SETTLE_MS`), so each step of its travel answers,
 *  as each of a wheel's does. */
export function fingerWheel({ type, touches }: TouchEvent) {
  const touch = touches.length === 1 ? touches[0] : null;
  const at = touch ? { x: touch.clientX, y: touch.clientY } : null;
  if (type !== "touchmove" || !at || !finger) {
    finger = type === "touchstart" ? at : null;
    return null;
  }
  const travel = { deltaX: finger.x - at.x, deltaY: finger.y - at.y };
  if (Math.hypot(travel.deltaX, travel.deltaY) < FINGER_SLOP) return null;
  finger = at;
  return new WheelEvent("wheel", travel);
}
// Where each box's last sequence ended, the boxes layout has moved since, and each box's
// extent where its layout last settled. A box is watched from its first scroll, through
// its own size and its children's, where content grows, so content that grew between
// sequences doesn't make the next one layout's. A box is watched while it stands in the
// page (`extents` holds the boxes watched): one a render takes out and puts back is
// watched afresh from its next scroll, so what its size did while it was away, and the
// offset it lost, don't make the reader's first scroll in it layout's.
const ended = new WeakMap<Element, number>();
const scrollSteps = new WeakMap<Element, number>();
const layoutMoved = new WeakSet<Element>();
const extents = new WeakMap<Element, number[]>();
const extentOf = (box: Element) => [
  box.scrollHeight,
  box.clientWidth,
  box.clientHeight,
];
const changedExtent = (before: number[] | undefined, after: number[]) =>
  before?.some((value, index) => value !== after[index]);
function watchLayout(box: Element) {
  if (extents.has(box)) return;
  extents.set(box, extentOf(box));
  const root = box === pageScroller ? document.documentElement : box;
  const sizes = new WeakMap<Element, number[] | null>();
  // Observe skipped children too, so revealing them supplies their first reading.
  const measure = (node: Element) =>
    skipped(node) ? null : [node.clientWidth, node.clientHeight, node.scrollHeight];
  const observer = sizeObserver(
    (entries) => {
      let changed = false;
      for (const { target } of entries) {
        const next = measure(target);
        const before = sizes.get(target);
        sizes.set(target, next);
        if (next && (!before || before.some((value, index) => value !== next[index])))
          changed = true;
      }
      if (changed) {
        if (ended.has(box) && box.scrollTop !== ended.get(box)) layoutMoved.add(box);
        else extents.set(box, extentOf(box));
      }
    },
    { counted: false },
  );
  const observe = (node: Element) => {
    sizes.set(node, measure(node));
    observer.observe(node);
  };
  observe(root);
  // The root's box can stand the window's height while the page's content grows past
  // it, so the page's children are watched too, as a box's are.
  for (const child of root.children) observe(child);
  const mutation = new MutationObserver((entries) => {
    for (const entry of entries) {
      for (const node of entry.addedNodes) if (node instanceof Element) observe(node);
      for (const node of entry.removedNodes)
        if (node instanceof Element) observer.unobserve(node);
    }
  });
  mutation.observe(root, { childList: true });
  if (box === pageScroller) return;
  // Each watch ends as its box leaves, so a box put back is watched afresh by one watch.
  const stop = watchOwner(box, {
    disconnect() {
      observer.disconnect();
      mutation.disconnect();
      extents.delete(box);
      stop();
    },
  });
}
// The page is watched from the start, so where it stands now counts as its last end.
watchLayout(pageScroller);
ended.set(pageScroller, pageScroller.scrollTop);

// A new landing or return takes the boxes from a scroll the browser drives, such as a
// wheel's or PageDown's, with the write that stops it (arrivals.js,
// `stopWhereItStands`), since no script can say where that scroll goes.
// Chromium can deliver one last compositor scroll after that cancellation, so the
// caller reads geometry and places the new destination once the stop is drawn
// (arrivals.js, `scrollDrawn`).
export function stopBrowserScroll(boxes: Iterable<Element>) {
  const stopped = [...boxes].filter(browserScrolls);
  for (const box of stopped) stopWhereItStands(box);
  return stopped.length ? scrollDrawn() : null;
}

let choices = 0;
const chosen = new WeakMap<Element, number>();
const kept = new WeakMap<Element, number>();
// How many choices the reader has made so far, for a keeper to note with a reading.
export const scrollChoices = () => choices;
// Whether the reader chose where `box` stands after the `count`th choice.
export const chosenSince = (box: Element, count: number) =>
  (chosen.get(box) ?? 0) > count;
const chooseScroll = (box: Element) => chosen.set(box, ++choices);
// The latest choice made by an input, a drag or a Leaf landing, rather than by a page's
// script or a screen reader, which each move a box in one jump. One that glides instead,
// as on a page that sets `scroll-behavior: smooth`, counts as the reader's, since nothing
// tells it from a drag of the scrollbar.
const steered = createStateAtom(0);
/** Whether the reader has scrolled anything themselves after the `count`th choice. */
export const steeredSince = (count: number) => steered.peek() > count;
// How many moves Leaf has started in `box` (`startScroll`).
export const scrollStarts = (box: Element) => starts.get(box) ?? 0;
// Record a landing before native scroll events, even if it coincides with layout.
// One that glides to where focus went steers as it ends, since until it paints, focus may
// still stand out of sight.
export function startScroll(box: Element, { glides = false } = {}) {
  started.add(box);
  starts.set(box, (starts.get(box) ?? 0) + 1);
  chooseScroll(box);
  if (!glides) steered.set(choices);
}
// The browser's travel into hidden content, until the sequence it starts has ended,
// which is before the second frame after.
let travel: object | null = null;
document.addEventListener(
  "beforematch",
  () => {
    const mark = (travel = {});
    nextFrame(() =>
      nextFrame(() => {
        if (travel === mark) travel = null;
      }),
    );
  },
  { capture: true },
);
// Opening a closed `<details>` onto its match fires no `beforematch`. A disclosure the
// reader opens activates its summary, which dispatches a click first; one that opens
// without that, as find-in-page opens one, travels into it, until the sequence the
// travel starts has ended. That travel counts only for the disclosure and the boxes
// inside it, since Leaf itself opens disclosures too, carrying one open across a
// revision (records/carry.js) while layout moves the page around it. The opening is read from
// its `open` attribute, whose record arrives before the next rendering update, rather
// than from `toggle`, which follows in a task of its own: on a busy main thread the
// rendering update that ends the travel's sequence can run first, and that end would
// read as layout's, so continuity would put back the place the travel left.
let activated: Element | null = null;
let opened: Element | null = null;
document.addEventListener(
  "click",
  ({ target }) => {
    const summary = target instanceof Element ? target.closest("summary") : null;
    const disclosure = summary?.parentElement;
    if (disclosure instanceof HTMLDetailsElement && !disclosure.open)
      activated = disclosure;
  },
  { capture: true },
);
new MutationObserver((records) => {
  for (const { target, oldValue } of records) {
    if (!(target instanceof HTMLDetailsElement) || !target.open || oldValue !== null)
      continue;
    if (activated === target) {
      activated = null;
      continue;
    }
    opened = target;
    nextFrame(() =>
      nextFrame(() => {
        if (opened === target) opened = null;
      }),
    );
  }
}).observe(document, {
  subtree: true,
  attributeFilter: ["open"],
  attributeOldValue: true,
});
const eventScroller = (target: EventTarget | null) =>
  target === document ? pageScroller : target instanceof Element ? target : null;
document.addEventListener(
  "scroll",
  ({ target }) => {
    const box = eventScroller(target);
    if (!box) return;
    if (skipped(box)) return;
    watchLayout(box);
    scrollSteps.set(box, (scrollSteps.get(box) ?? 0) + 1);
    if (scrollKeyLast) keyScrolled.add(box);
    else keyScrolled.delete(box);
    if (readerScrolls(box)) steered.set(++choices);
  },
  {
    capture: true,
    passive: true,
  },
);
// The scroll an input sets off in `box`, the one box it moves (`scrollsFor`;
// readings/scroll-containers.js, `inputScroller`), is the reader's from the input: the browser
// applies it a frame or more later, Firefox each wheel's and key's, and the box's first
// scroll event comes later still. Read from that event, it was nobody's meanwhile, so a
// step pressed just after PageDown didn't wait for it (`afterBrowserScroll`), and a
// keeper that wrote a log's end as entries streamed in took the box from a wheel or
// PageUp aimed up it, every time in Firefox. So the input starts the box's sequence
// (arrivals.js, `startReaderScroll`), says whether a key set it going, as each of its
// scroll events does, and records which way it heads the box and where it found it
// (`readerScroll`).
const UP_KEYS = new Set(["PageUp", "ArrowUp", "Home"]);
// The ways an input heads a box, each ranking above the one before: a scroll heads the
// way the furthest-ranked of its inputs does.
const HEADINGS = ["down", "across", "up"] as const;
type ReaderScroll = {
  heads: (typeof HEADINGS)[number];
  top: number;
  fromEnd: number;
  starts: number;
};
const asked = new WeakMap<Element, ReaderScroll>();
export function aimScroll(box: Element, event: Event) {
  if (scrollKeyLast) keyScrolled.add(box);
  else keyScrolled.delete(box);
  const was = readerScrolls(box) ? asked.get(box) : undefined;
  const { top } = startReaderScroll(
    box,
    event instanceof WheelEvent ? event : undefined,
  );
  // A wheel heads down or up where it moves along that axis (arrivals.js, `wheelAxis`),
  // as a trackpad's scroll down does though it drifts across a little. The keeper's write
  // of the end then costs the reader that drift, and holding the end for it would leave
  // a log entries stream into unfollowed through every such scroll.
  let heads: ReaderScroll["heads"] = "across";
  if (event instanceof WheelEvent) {
    if (wheelAxis(event) === "top") heads = event.deltaY > 0 ? "down" : "up";
  } else if (event instanceof KeyboardEvent) {
    const shifted = event.key === " " && event.shiftKey;
    heads = UP_KEYS.has(event.key) || shifted ? "up" : "down";
  }
  if (was && HEADINGS.indexOf(was.heads) >= HEADINGS.indexOf(heads)) return;
  const fromEnd = scrollLimit(box) - top;
  const leaf = starts.get(box) ?? 0;
  asked.set(box, was ? { ...was, heads } : { heads, top, fromEnd, starts: leaf });
}
// The scroll the reader's input has asked the browser for in `box` while it runs
// (`aimScroll`), though the box may not have moved yet: which way it heads the box, down
// to its end, up, which takes the reader from it, or across, which leaves them at it;
// where its first input found the box (arrivals.js, `startReaderScroll`), from its top
// and from its end; and how many moves Leaf had started in the box then
// (`startScroll`). Null where no such scroll runs. A writer that would put the box at
// its end asks this first, as its keeper does (`followEnd`): its write would cancel a
// scroll up or across, a wheel across a log's long lines as surely as one up it, and
// takes a reader heading down where they were going.
export const readerScroll = (box: Element) =>
  (readerScrolls(box) && asked.get(box)) || null;
// Whether `box` has moved toward its lower end (`down`) or its upper one since its last
// scroll sequence ended, layout aside. A wheel's sequence ends only when its gesture
// does, and the browser may scroll before the page hears the wheel, as it does for
// macOS's precise wheels, so the event that takes a box to its end finds it there.
export function carriedToward(box: Element, down: boolean) {
  const from = ended.get(box);
  if (from === undefined || layoutMoved.has(box)) return false;
  return down
    ? box.scrollTop > from + SCROLL_SLACK
    : box.scrollTop < from - SCROLL_SLACK;
}
export function placeKept(...boxes: Element[]) {
  for (const box of boxes) kept.set(box, box.scrollTop);
}
watchScrollEnds((box) => {
  if (box.getRootNode() !== document) return;
  const leafStarted = started.delete(box);
  if (skipped(box)) {
    scrollSteps.delete(box);
    layoutMoved.delete(box);
    return;
  }
  watchLayout(box);
  const extent = extentOf(box);
  const repeated = (scrollSteps.get(box) ?? 0) > 1;
  scrollSteps.delete(box);
  const travelled = leafStarted || repeated || travel !== null || opened?.contains(box);
  const chosenHere =
    travelled ||
    (ended.get(box) !== box.scrollTop &&
      !layoutMoved.has(box) &&
      !changedExtent(extents.get(box), extent));
  if (chosenHere && kept.get(box) !== box.scrollTop) {
    chooseScroll(box);
    if (travelled) steered.set(choices);
  }
  ended.set(box, box.scrollTop);
  layoutMoved.delete(box);
  extents.set(box, extent);
  kept.delete(box);
});

// The furthest a box scrolls down: its scroll height less what its scrollport shows.
export const scrollLimit = (box: Element) =>
  Math.max(0, box.scrollHeight - portHeight(box));

// How far short of a scroll edge a box still stands at it: fractional layout and scaled
// displays leave the browser a pixel short of where a scroll was aimed.
export const SCROLL_SLACK = 2;
export const atScrollEnd = (box: Element) =>
  scrollLimit(box) - box.scrollTop <= SCROLL_SLACK;
export const scrollToEnd = (box: Element) => setScroll(box, { top: scrollLimit(box) });

// A reading step or jump to an edge takes over native motion, at once or in a glide.
export function stepTo(box: Element, top: number, { glides = false } = {}) {
  // Go-to requests the edges with ±Infinity. The browser treats either as zero.
  const goal = Math.max(0, Math.min(scrollLimit(box), Math.round(top)));
  if (browserScrolls(box)) stopWhereItStands(box);
  if (glides && motionPlays()) glideTo(box, goal);
  else if (!setScroll(box, { top: goal })) return;
  startScroll(box);
}

// Apply a relative movement to the scroller the caller resolved. Keeping the box explicit
// lets document reading continuity and anchor travel share the operation without either
// owning the other's default destination. A move of less than a pixel is none: written,
// it would still stop a smooth scroll under way in the box.
//
// A box stores a whole-pixel offset, rounding a fractional one (Chromium to the nearest,
// WebKit down: measured in both, at device pixel ratios 1 and 2), and words stand at
// fractions of a pixel. So an instant move lands less than a pixel off its aim,
// and the box remembers its aim while it stands where the move left it (`aimedTop`).
// A place read there, and a keeper's next correction, start from the aim: started
// from where the box landed, each move's rounding would add to the last, and a line
// would creep across the screen revision by revision, or frame by frame of a fold.
const aims: WeakMap<Element, { aim: number; at: number }> = new WeakMap();
export const moveScrollerBy = (box: Element, top: number) => {
  const aim = box.scrollTop + top;
  setScroll(box, { top: aim });
  if (Math.abs(aim - box.scrollTop) < 1) aims.set(box, { aim, at: box.scrollTop });
  else aims.delete(box);
};
// Where Leaf last aimed `box`, while it stands where that move left it, else its offset.
// A move that landed a pixel or more off was cut off by the box's range, and names no
// position the box stands at.
export const aimedTop = (box: Element) => {
  const kept = aims.get(box);
  return kept?.at === box.scrollTop ? kept.aim : box.scrollTop;
};

// How much of a move a box can make from where it stands, or from `from`: a box at its
// end moves no further, whatever it is asked.
export const reachable = (box: Element, top: number, from: number = box.scrollTop) =>
  Math.max(-from, Math.min(scrollLimit(box) - from, top));

// Run `then` once the scroll a key has the browser drive in `box`, as Space's and
// PageDown's are, has ended, and say whether it waits. A step pressed while others wait
// on the box joins them, so they run in the order pressed, and none of them runs if Leaf
// moves the box meanwhile.
const waiting: WeakMap<Element, { starts: number; steps: (() => void)[] }> =
  new WeakMap();
export function afterBrowserScroll(box: Element, then: () => void) {
  const queued = waiting.get(box);
  if (queued) {
    queued.steps.push(then);
    return true;
  }
  if (!keyScrolled.has(box) || !browserScrolls(box)) return false;
  const wait = { starts: starts.get(box) ?? 0, steps: [then] };
  waiting.set(box, wait);
  const stop = watchScrollEnds((ended) => {
    if (ended !== box) return;
    stop();
    waiting.delete(box);
    if ((starts.get(box) ?? 0) === wait.starts) for (const step of wait.steps) step();
  });
  return true;
}

// Watch the size of a box and of each child it holds, as children come and go: what
// changes a scroller's room, its end or what it holds.
export function watchHeld(
  box: Element,
  changed: (entries: ResizeObserverEntry[]) => void,
): () => void {
  const observer = sizeObserver(changed);
  observer.observe(box);
  for (const child of builtIn(box, "children")) observer.observe(child);
  const children = new MutationObserver((records) => {
    for (const { addedNodes, removedNodes } of records) {
      for (const node of addedNodes)
        if (node instanceof Element) observer.observe(node);
      for (const node of removedNodes)
        if (node instanceof Element) observer.unobserve(node);
    }
  });
  children.observe(box, { childList: true });
  return () => {
    observer.disconnect();
    children.disconnect();
  };
}

// A box standing on its foot beside a field that writes into it, as a thread's view in
// the panel stands on its field, keeps what stands at its foot as the field takes room
// from it or gives it back: the box gives way at its top, so the message the user is
// answering stays beside their words. What they are using in the box itself (`inUse`),
// such as a message they edit, stays in sight, though a phone's keyboard takes more room
// than stands above it. A reading in which what the box holds changed size
// too keeps nothing, leaving that change to the code that places it, a reply drawn or a
// send. Where the foot stood is read at each of the box's scrolls and readings, before
// the next change of its room. Read when that change is answered, by a keystroke's
// handler, it was read too late wherever the room had already changed, which Firefox
// showed for a draft from another tab or a resized window. The exception is the clamp a
// growth makes at the box's end, whose scroll can arrive before the reading that answers
// the growth. While a scroll the reader's input asked of the box runs (arrivals.js,
// `readerScrolls`), the box owes the move, and makes it from wherever that scroll took
// the box once it ends: made at once, it cancelled the scroll in Firefox, which applies
// a wheel's a frame or more after the wheel. A scroll that took the box to an edge, as
// Home takes it to its top, leaves the reader there, and a move Leaf starts in the box
// meanwhile (`startScroll`), as `g g` does, takes it somewhere of its own: either
// cancels the debt, which paid after it took the reader back down from the top.
export function keepFoot(
  box: HTMLElement,
  inUse: () => Element | null | undefined,
): () => void {
  let foot: { room: number; top: number } | null = null;
  // As much of the move `by` as leaves in sight what the user is using, if it was.
  const leaving = (by: number, before: number, room: number) => {
    const at = inUse()?.getBoundingClientRect();
    if (!at || at.height >= room + 1) return by;
    const top = at.top - box.getBoundingClientRect().top - box.clientTop;
    const seen = top + at.height > 0 && top < before;
    return seen ? Math.min(top, Math.max(by, top + at.height - room)) : by;
  };
  // The move the box owes, and how many moves Leaf had started in it when it began to.
  let owed: { by: number; starts: number } | null = null;
  const stopWatching = watchHeld(box, (entries) => {
    const room = box.clientHeight;
    if (foot && room !== foot.room && entries.every(({ target }) => target === box)) {
      const by = leaving(foot.top + foot.room - room - box.scrollTop, foot.room, room);
      if (readerScrolls(box))
        owed = {
          by: (owed?.by ?? 0) + by,
          starts: owed?.starts ?? starts.get(box) ?? 0,
        };
      else moveScrollerBy(box, by);
    }
    foot = { room, top: box.scrollTop };
  });
  const stopEnds = watchScrollEnds((ended) => {
    if (ended !== box || !owed) return;
    const { by, starts: since } = owed;
    owed = null;
    const atEdge = box.scrollTop <= SCROLL_SLACK || atScrollEnd(box);
    if (!atEdge && (starts.get(box) ?? 0) === since) moveScrollerBy(box, by);
    foot = { room: box.clientHeight, top: box.scrollTop };
  });
  const scrolled = () => {
    if (
      !foot ||
      (box.clientHeight > foot.room && box.scrollTop < foot.top && atScrollEnd(box))
    )
      return;
    foot.top = box.scrollTop;
  };
  box.addEventListener("scroll", scrolled, { passive: true });
  return () => {
    stopWatching();
    stopEnds();
    box.removeEventListener("scroll", scrolled);
  };
}

export type BoxExtent = { extent: number; limit: number };
export type EndKeeper = {
  stop: () => void;
  check: () => void;
  standsAtEnd: () => boolean;
};

// A box that follows its end, as a margin card's transcript and a block bounded at its
// end (readings/bounds.js) do, keeps a reader who stands at its end there through whatever
// changes its size or what it holds: its room, as the reply box beside a card's
// transcript takes height or gives it back, or the card refits; an entry drawn at its
// end; an entry growing after it is drawn, as a picture in it loads. A reader who
// scrolled back keeps their offset. Whether the reader stands at the end is read at each
// scroll, against the end as the box stood after its last change, since by the time a
// change is seen its end has already moved past them, and a scroll whose event arrives
// between the change and its size reading reached the end the reader saw.
// A wheel, finger or key heading the box up, or across a log's
// long lines, takes it from the keeper at the input (`readerScroll`): the browser applies
// that scroll a frame or more later, Firefox each wheel's and key's, and the keeper's
// write of the end in between cancelled every one, a horizontal wheel's too. So the
// keeper writes nothing until that scroll ends, and then, at its first reading of the
// drawn box, puts a reader who stood at the end and whom the scroll left there at the
// end that moved meanwhile, as an input a handler prevented leaves them; a reader the
// scroll took away stays where it took them, and so does one Leaf moved meanwhile, as
// `g g` does. Layout moves the box meanwhile too, as a log emptied and refilled is
// clamped to its top, and no reading tells its moves from the reader's: a reading
// before the scroll's own event can find the box already moved. So the input says.
// Across, the reader moves the box up or down by nothing, so every such move is
// layout's. Up, they stayed where the box stands where the input found it, from its top
// or, where layout carried it up with entries a log lost, from its end. A reader
// heading down still stands at the end, and the keeper's write takes them where they
// were going, so a log a reader wheels down at its end keeps following its entries
// through the wheel. During a glide of Leaf's own, the reader stands at the end if the
// glide is headed there (arrivals.js, `glideGoal`): an entry drawn before `u` has moved
// the box doesn't take them back, and one drawn while `d` takes them to the end brings
// them to the new one. Layout may carry the box the other way in the change itself, as
// Chromium's scroll anchoring did by 58px as a shorter window shrank a card's
// transcript, and that reader still stands at the end. A box the browser doesn't draw,
// as in a hidden tab or a shut disclosure, is read only once it is drawn again: its
// layout says nothing meanwhile of where its reader stands, and reading it makes the
// browser lay out what it skips (readings/bounds.js). A change that
// leaves the end where it stood, and the reader at it, asks nothing, and one that leaves
// the reader at the new end writes nothing, since no scroll write that moves nothing is
// made (arrivals.js, `setScroll`): in Firefox, a card that put its transcript back at an end it already
// stood at flattened the rubber band of every flick into it. Content the reader opens in
// the box is no news at its end: a reading that finds content shown since the last one
// (it lost its `hidden`, or a disclosure opened) after the reader pressed a disclosure
// in the box (a `<summary>`, or a button with `aria-expanded`), or travelled into hidden content there (`beforematch`, which
// Leaf's travel and the browser's find fire), leaves the reader where they stand. A
// summary's fold opens so in a card's transcript, and following its growth carried the
// reader past the press or the message they had gone to. Content shown otherwise, as
// news a card releases opens a summary over messages the reader is on, is followed as
// anything drawn at the end is. Whenever the end moves
// under a reader who stood at it, the box first asks `yields`, with how it stood before
// the change (its scroll height and end), whether another placer places this end, as
// the thread places an answer to the user's turn (answers.js, `placesEnd`); a
// bounded log has none. It asks even where layout has already carried the reader to the
// new end, as Chromium's scroll anchoring does when the node it holds still stands
// below the growth, such as the end of an answer whose picture loads.
//
// While the reader stands at the end, the box takes no scroll anchoring. A log that drops
// its first line for each one it gains keeps its height, so its end asks for no scroll,
// but anchoring would hold the line at its top and carry the reader back by a line each
// time. Away from the end, anchoring is what keeps their line.
//
// A press that begins in the box, as a drag over a line's words does, turns this round
// until its click has come: the line under the pointer stays, by anchoring and by the
// keeper writing nothing. The reader is then taken to the end they stood at, unless the
// press moved the box, as a drag past its edge does, which shows as what they pressed
// standing somewhere else.
//
// The keeper reads the box at each of its size readings. An owner that sees what the box
// holds change asks it to read the box at once (`check`), as readings/bounds.js does for a log:
// text grows a box without resizing any box a size observer reports, as text appended
// to a `<pre>` log does, and a log emptied and refilled in two steps is clamped to its
// top in between, which only a reading at that moment sees as the reader still at its
// end. The keeper says whether its reader stands at the end (`standsAtEnd`), by the test
// it follows by or at the end as the box now stands, but not while an input heads the
// box up or across, as a revision asks of a bounded log to record its place (readings/bounds.js,
// `followingItsEnd`): a place recorded at the end then put the log back there and
// cancelled the wheel.
export function followEnd(
  box: Element,
  yields: (before: BoxExtent) => boolean = () => false,
): EndKeeper {
  let stood: (BoxExtent & { top: number; end: boolean }) | null = null;
  const stand = ({ extent, limit }: BoxExtent) => {
    const top = box.scrollTop;
    stood = { top, extent, limit, end: limit - top <= SCROLL_SLACK };
    anchor();
  };
  let press: { on: Element; at: number; top: number } | null = null;
  const anchor = () => {
    inlineStyle(box).overflowAnchor = stood?.end && !press ? "none" : "";
  };
  const extentNow = () => ({ extent: box.scrollHeight, limit: scrollLimit(box) });
  // A box not drawn, as a closed tab's panel isn't, reads as empty, so a reading there
  // would stand its reader at an end of zero and send them to the end when the panel
  // shows again.
  const drawn = () => box.checkVisibility({ contentVisibilityAuto: true });
  // The reader may have moved back before the next scroll event.
  const atStoodEnd = () => {
    if (!stood) return false;
    const goal = glideGoal(box);
    if (goal !== null) return goal >= stood.limit - SCROLL_SLACK;
    return stood.end && box.scrollTop >= stood.top - SCROLL_SLACK;
  };
  // Whether the reader's input heads the box up or across (`readerScroll`).
  const leaving = () => (readerScroll(box)?.heads ?? "down") !== "down";
  // The reader's scroll the keeper holds the end back for, with whether the reader stood
  // at the end as it began, kept past the scroll's end until a reading of the drawn box
  // settles it.
  let held: (ReaderScroll & { end: boolean }) | null = null;
  const holds = () => {
    const asked = readerScroll(box);
    if (!stood || !asked || asked.heads === "down") return false;
    held = { ...asked, end: held?.end ?? stood.end };
    return true;
  };
  // Whether the reader's scroll left them at the end the keeper held back (the header).
  const stayed = ({
    end,
    starts: since,
    heads,
    top,
    fromEnd,
  }: ReaderScroll & { end: boolean }) =>
    end &&
    (starts.get(box) ?? 0) === since &&
    (heads === "across" ||
      box.scrollTop === top ||
      Math.abs(scrollLimit(box) - box.scrollTop - fromEnd) < 1);
  // Whether the reader's latest input, since the last reading, asked to open content in
  // the box, and whether content was shown there since the last reading (the header).
  let asked = false;
  let shown = false;
  const stopAsking = onUserInput(() => {
    asked = false;
  });
  const ask = () => {
    asked = true;
  };
  const pressed = ({ target }: Event) => {
    const press = target instanceof Element ? target.closest(DISCLOSURE) : null;
    if (press && box.contains(press)) ask();
  };
  box.addEventListener("beforematch", ask, { capture: true });
  box.addEventListener("click", pressed, { capture: true });
  const showing = new MutationObserver((records) => {
    for (const { target, attributeName } of records)
      if (
        target instanceof Element &&
        (attributeName === "open"
          ? target.hasAttribute("open")
          : !target.hasAttribute("hidden"))
      )
        shown = true;
  });
  showing.observe(box, { subtree: true, attributeFilter: ["hidden", "open"] });
  const check = () => {
    if (press) return;
    const opened = asked && shown;
    asked = shown = false;
    if (!drawn()) return;
    if (!holds()) {
      const scroll = held;
      held = null;
      if (scroll && stood) {
        if (stayed(scroll) && !opened && !yields(stood)) scrollToEnd(box);
      } else if (
        stood &&
        !opened &&
        (scrollLimit(box) !== stood.limit || !atScrollEnd(box)) &&
        atStoodEnd() &&
        !yields(stood)
      )
        scrollToEnd(box);
    }
    stand(extentNow());
  };
  const stopWatching = watchHeld(box, check);
  const scrolled = () => {
    if (!press && drawn()) stand(stood ?? extentNow());
  };
  const stopEnds = watchScrollEnds((ended) => {
    if (ended === box) check();
  });
  const topOf = (node: Element) => node.getBoundingClientRect().top;
  const stopPresses = onPress((_start, path) => {
    const on = path.find((node) => node instanceof Element);
    if (!on || !path.includes(box) || !atStoodEnd()) return;
    press = { on, at: topOf(on), top: box.scrollTop };
    anchor();
    return () => () => {
      // The keeper stopped while the press was down.
      if (!press) return;
      const { at, top } = press;
      press = null;
      const kept =
        box.scrollTop === top ||
        !on.isConnected ||
        (on !== box && Math.abs(topOf(on) - at) < 1);
      if (kept && stood) stood.top = box.scrollTop;
      else if (drawn()) stand(extentNow());
      check();
    };
  });
  // Where the box stands as the keeper starts is its first reading. Left to the first
  // scroll event or size reading, it took in whatever changed before that: an entry
  // appended to a log just opened at its end left the reader short of it for good.
  if (drawn()) stand(extentNow());
  box.addEventListener("scroll", scrolled, { passive: true });
  return {
    stop: () => {
      stopWatching();
      stopEnds();
      stopPresses();
      press = null;
      inlineStyle(box).overflowAnchor = "";
      showing.disconnect();
      stopAsking();
      box.removeEventListener("beforematch", ask, { capture: true });
      box.removeEventListener("click", pressed, { capture: true });
      box.removeEventListener("scroll", scrolled);
    },
    check,
    standsAtEnd: () => !leaving() && (atStoodEnd() || atScrollEnd(box)),
  };
}
