/* Primary pointer press tracking and light-dismissal ("press away").

   This module keeps the one reading of the press in progress (`pressing`, `onPress`),
   from its `pointerdown` through the compatibility events its release owes, and owns
   per-press records (`pressRecords`), release-click claiming (`claimReleaseClick`),
   control stand-ins (`standsFor`), and light dismissal (`onPressAway`).

   Rejected: each owner keeping its own press tracker, which is how holds came to read
   the in-between node a label press goes through, and how owners came to wait out a
   release's click each its own way, by a timer the next press could outrun or a flag
   held until the next press, and a flag a stopped release left standing.

   Its listeners start at import, from focus.ts (`startPressTracking`), at the place in
   the window's capture order that focus.ts's own listeners rely on: after the press's
   place input and before the label press. They move into the root's scope with
   focus.ts's listeners, once the last of the items that move focus.ts's readers into
   components (notes/effect-ui-transition.md, items 2, 8 to 11 and 13) has done so.

   Depends only on input observation, focus targets, pointer activation classification,
   and composed ancestry. */
import { deepFocus, onDocumentKeyboardFocus } from "./focus-targets.js";
import { onUserInput } from "./user-inputs.js";
import { pressIsKeyboardActivation } from "../base/pointer.js";
import { renderedParent } from "../lib/shadow-tree.js";

type Press = {
  pointerId: number;
  path: EventTarget[];
  ends: ((event: Event, completed: boolean) => (() => void) | void | null)[];
  overs: (() => void)[];
  released: boolean;
  clickClaimed: boolean;
};

type PressLifecycleHooks = {
  /** Runs when a new primary press begins, ahead of external `onPress` readers; may
   * return the first `end` callback to run when that press ends. */
  onBegin: (event: PointerEvent, path: EventTarget[]) => (() => void) | null | void;
  /** Runs on `pointerup` / `pointercancel` ahead of `endPress`, independent of
   * `press?.pointerId` and `press.released`. */
  onPointerEnd: (event: PointerEvent, type: "pointerup" | "pointercancel") => void;
  /** Runs on `blur` and `contextmenu` ahead of `endPress`. */
  onCancel: () => void;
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
// place's, so pressing it puts away nothing a press in the place would keep. Because
// the browser delivers neither pointer events from inside a child `<iframe>` nor a
// signal separating a click there from Tabbing into it, focus leaving this document
// for an `<iframe>` (`onDocumentKeyboardFocus` + `deepFocus`) also treats the frame's
// own path as a press away; Tabbing into a child frame therefore dismisses open
// surfaces outside it (panel views, comment boxes, margin previews), unlike Tabbing to
// another element in this document.
const standIns: WeakMap<Element, () => Element | null> = new WeakMap();
export const standsFor = (control: Element, place: () => Element | null) => {
  standIns.set(control, place);
};
const pathOf = (node: Node): EventTarget[] => {
  const at: EventTarget[] = [];
  for (let cur: Node | null = node; cur; cur = renderedParent(cur)) at.push(cur);
  return [...at, document, window];
};
const pressedAt = (path: EventTarget[]): EventTarget[] => {
  const control = path.find((node) => node instanceof Element && standIns.has(node));
  const place = control instanceof Element ? standIns.get(control)?.() : null;
  return place ? pathOf(place) : path;
};
export const onPressAway = (
  away: (path: EventTarget[]) => boolean,
  dismiss: (path: EventTarget[], from: EventTarget[]) => void,
) => {
  const stopPress = onPress((start, begun) => {
    const from = pressedAt(begun);
    return start.button === 0 && away(from)
      ? (end, completed) => {
          const path = pressedAt(end.composedPath());
          if (completed && away(path)) dismiss(path, from);
        }
      : null;
  });
  // Pointer presses inside a child frame never reach this document; focus moving from
  // this document into that frame dismisses surfaces outside the frame's ancestors.
  const stopFrame = onDocumentKeyboardFocus((focused) => {
    if (focused) return;
    const frame = deepFocus();
    if (frame?.localName !== "iframe") return;
    const path = pathOf(frame);
    if (away(path)) dismiss(path, path);
  });
  return () => {
    stopPress();
    stopFrame();
  };
};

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

let started = false;
/** Wire press listeners once, called by `focus.ts` at the exact point in the
 * window/document capture order where press tracking sits between place-input and
 * label-press listeners. */
export function startPressTracking(hooks: PressLifecycleHooks) {
  if (started) return;
  started = true;
  onUserInput((event) => {
    if (event.type !== "blur") return;
    hooks.onCancel();
    endPress(event, false);
  });
  // A tap that stands the user on a block reveals its control before the tap's click
  // is aimed, so the click lands on a control the press never touched. So a toolbar of
  // marks (`.lf-mark-bar`, or a lone mark that is its own, `data-lf-bar`) or a block's
  // control (`data-lf-control-for`, records/block-controls.js) that a tap reveals under
  // the finger takes only a click whose press began on it; Enter's click carries no
  // press. A mouse press that began elsewhere clicks no mark, so a toolbar always shown
  // loses no press to it.
  document.addEventListener(
    "click",
    (event) => {
      if (pressIsKeyboardActivation(event)) return;
      const revealed = event
        .composedPath()
        .find(
          (node): node is Element =>
            node instanceof Element &&
            node.matches(".lf-mark-bar, [data-lf-bar], [data-lf-control-for]"),
        );
      const claimed = press?.clickClaimed && event.isTrusted;
      if (!claimed && !(revealed && !press?.path.includes(revealed))) return;
      if (claimed) press!.clickClaimed = false;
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
      const firstEnd = hooks.onBegin(event, path);
      if (firstEnd) begun.ends.push(firstEnd);
      for (const read of pressReaders) {
        const end = read(event, path);
        if (end) begun.ends.push(end);
      }
    },
    { capture: true, passive: true },
  );
  const pointerEnds: readonly ("pointerup" | "pointercancel")[] = [
    "pointerup",
    "pointercancel",
  ];
  for (const type of pointerEnds)
    addEventListener(
      type,
      (event) => {
        hooks.onPointerEnd(event, type);
        if (event.pointerId === press?.pointerId) endPress(event, type === "pointerup");
      },
      { capture: true, passive: true },
    );
  addEventListener(
    "contextmenu",
    (event) => {
      hooks.onCancel();
      endPress(event, false);
    },
    { capture: true, passive: true },
  );
}
