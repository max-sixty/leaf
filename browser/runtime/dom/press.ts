/* What the user has hold of, and light dismissal ("press away"). They hold the primary
   pointer's press, from its `pointerdown` until the browser has delivered what its
   release owes, and whatever a widget says they hold (`dragHeld`).

   Every owner that judges a gesture where it starts and acts where it ends reads both
   from this one press: `onPress` hears it begin and end, `afterPress` waits for it to be
   over, `pressRecords` keeps what an owner knows of it, `claimReleaseClick` takes its
   click, and `onPressAway` puts a surface away. `pressLayer` hears the browser while the
   document's root stands.

   Rejected: each owner tracking presses itself, which left each to wait out a release's
   click its own way, by a timer the next press could outrun or a flag that a stopped
   release left standing. */
import { Atom, AtomRegistry, Effect, Layer, Option } from "/vendor/effect.js";
import { browserScrolls } from "./arrivals.js";
import { PRESSES } from "./control-selectors.js";
import { hearInputs } from "./user-inputs.js";
import { pressIsKeyboardActivation } from "../base/pointer.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { renderedParent } from "../shared/shadow-tree.js";
import { HOLD } from "../shared/widget-events.js";

type PressEnd = (end: Event, completed: boolean) => (() => void) | void | null;
type Press = {
  start: PointerEvent;
  path: EventTarget[];
  ends: PressEnd[];
  overs: (() => void)[];
  // What waits for the click a finger's tap owes (`onPressAway`).
  atClick: (() => void)[];
  released: boolean;
  clickClaimed: boolean;
};

type PressReader = (start: PointerEvent, from: EventTarget[]) => PressEnd | null | void;

// The primary pointer's press, from its `pointerdown` until it is over: its pointer and
// the nodes under its start, read after the event has gone, when the platform no longer
// reports its path. `onPress(start, path)` hears each press begin and returns what
// hears it end, as `end(event, completed)`, which may in turn return what hears it be
// over. Only an unclaimed release completes it, or its click where Safari on iOS 27
// holds a finger's release back until the next finger lands. A touch scroll can cancel a
// press, a native menu can swallow its release, and the window can lose the press
// altogether.
// A gesture judged where it starts and acted on where it ends reads both from one press.
//
// An ended press is `released` and still the one `pressing()` returns until the browser
// has delivered what its release owes: the compatibility `mouseup` and `click` (or
// `auxclick`) the page's controls act on. A mouse delivers them in the release's own
// task or not at all: Firefox can omit the click if the release replaces its target.
// A finger's tap delivers its click in a later task, once the browser recognizes it.
// So the press is over at the task after a mouse release, a cancellation or a tap's
// click, or after any newer input, which no compatibility event of this press follows.
// A key or the next press ends it as it goes down, since the browser may deliver either
// ahead of any task queued at the release. An owner keeps what it knows of one press
// against the press itself (`pressRecords`), so what it knows can't outlast it: a
// release a widget stops, or one let go off the window, still ends it here, where no
// widget's listener runs first.
//
// The user holds a press through a mouse release's click, and until a finger's release,
// since a browser can owe a tap no click: Safari on an iPhone sends none for a tap on
// plain words.
type Presses = Readonly<{ press: Press | null; held: boolean; owed: boolean }>;
const IDLE: Presses = { press: null, held: false, owed: false };
const presses = createStateAtom<Presses>(IDLE);
/** The press under way, the same object until it is over. */
export const pressAtom = Atom.make((get) => get(presses.atom).press);
export const pressing = () => readAtom(pressAtom);
/** Whether the user is pressing, read through `get`. */
export const pressHeld = (get: AtomRead) => get(presses.atom).held;
/** Whether a press's click can still come, read through `get`, as while a tap's
 *  `mousedown` moves focus: from the press's start, since Safari on iOS 27 can send the
 *  click before the release, until the click, or until the press is over without one. */
export const clickOwed = (get: AtomRead) => get(presses.atom).owed;
/** What `atom` says, kept as a press found it while the user holds it (`pressHeld`). Focus
 *  moves as the button goes down, and the user may yet let go elsewhere, having pressed
 *  nothing. */
export const heldInPress = <A>(atom: Atom.Atom<A>) =>
  Atom.make((get): A => {
    const now = get(atom);
    return pressHeld(get) ? Option.getOrElse(get.self<A>(), () => now) : now;
  });
// How many holds widgets say stand (`HOLD`, shared/widget-events.js), each until its promise
// settles, as it must when the element leaves the page too: one left standing would hold
// every waiter for the rest of the page's life.
const widgetHolds = createStateAtom(0);
/** Whether the user has hold of something in a widget, as by a drag, a grab by keys or a
 *  scrub the log has not taken yet, read through `get`. A grab by keys has no press, so
 *  a revision (annotations/composing/engagement.js, `midComposition`) and a reload
 *  (dom/focus.js, `midUse`) each wait for this and for `pressHeld`. ⌘Z waits for this
 *  alone (records/undo.js, `available`), since waiting for every press would drop Undo's
 *  chip at each one. */
export const dragHeld = (get: AtomRead) => get(widgetHolds.atom) > 0;
/** Hears each press begin, until the returned stop. */
export const onPress = (read: PressReader) =>
  documentRuntime.registry.subscribe(pressAtom, (begun) => {
    if (!begun) return;
    try {
      const end = read(begun.start, begun.path);
      if (end) begun.ends.push(end);
    } catch (error) {
      reportError(error);
    }
  });
/** Runs `then` once the press under way is over, or now where there is none. What the user
 *  is pressing has to stand where it was until its click arrives, so what a press's own
 *  move of the caret would change under it waits by this. */
export const afterPress = (then: () => void) => {
  const under = pressing();
  if (under) under.overs.push(then);
  else then();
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
      const now = pressing();
      if (now?.start.pointerId === event.pointerId && !now.released)
        records.set(now, value);
      return value;
    },
    kept() {
      const now = pressing();
      return (now && records.get(now)) ?? null;
    },
  };
}
// Whether a pointer event is the press under way's own: its pointer's events while it is
// down, and the release or cancel that ends it, but not that pointer hovering on after.
export const pressHolds = (event: PointerEvent) =>
  pressing()?.start.pointerId === event.pointerId &&
  (event.type !== "pointermove" || !pressing()?.released);
// GTK's drag threshold, the widest of the desktop platforms', so an unsteady hand still
// presses.
const DRAG_THRESHOLD = 8;
/** Whether the mouse's or pen's press under way stands far enough from its start, at
 *  `event`, to be a drag. The browser itself judges how far a finger's tap may slide. */
export const pressDragged = ({ clientX, clientY }: MouseEvent) => {
  const start = pressing()?.start;
  return (
    start !== undefined &&
    start.pointerType !== "touch" &&
    Math.hypot(clientX - start.clientX, clientY - start.clientY) > DRAG_THRESHOLD
  );
};
// Takes the click of a press that does nothing (annotations/composing/pointer-claim.js),
// so it activates nothing under the pointer and its release puts no surface away.
// Keyboard clicks carry no count and are never claimed.
export const claimReleaseClick = () => {
  const now = pressing();
  if (now) now.clickClaimed = true;
};
// A press away from a surface puts it away: a primary press that begins outside it and
// completes outside it, `away(path)` reading each end's composed path. That is how the
// platform judges its own light dismissal (a popover's), so a drag that starts outside
// and ends inside, or inside and ends outside, leaves the surface open, a touch scroll
// the browser cancels puts nothing away, and a finger and a mouse are one route. A
// finger that stops a flick's scroll puts nothing away either, though Chrome on Android
// ends its press as it ends a tap's. A secondary press, which opens a context menu on
// one platform before its release and after it on another, puts nothing away. The
// surface goes as the press completes, after the press's own handlers have read the
// scene it began in, and before its click, which may open what replaces it;
// `dismiss(path, from)` hears both ends' paths. Safari
// on an iPhone sends a tap no click if a control comes into view after the finger
// lifts, taking it for a menu that opened, as a draft's Edit does once its editor
// closes. So a tap on a control puts the surface away as the click arrives, or once the
// press is over without one. Every surface that goes on a press elsewhere goes by this,
// rather than by a listener of its own on `pointerdown`, `mousedown` or `click`, each
// of which judged a different press. Leaf's modal dialogs are the exception
// (lib/press-outside.js): a press on a dialog's backdrop lies inside the dialog's path,
// and a dialog put away before the click sends that click to the page it uncovered. A
// surface decides for itself whether a press a pointer mode claims, a stroke or a
// capture, is one away from it. A control standing in for a place elsewhere
// (`standsFor`), as the beacon stands for the comment box it points at
// (annotations/annotation-overlay/writing-beacon.js), is pressed at that place: the
// place's path comes before its own, so pressing it puts away nothing that a press in
// the place, or on the control itself, would keep. A press inside a child frame goes to
// the frame's document, and `onPressAway` hears nothing of it, just as such a press
// closes no popover in Chromium, Firefox or WebKit. Focus entering the frame doesn't
// count as that press either. Tab and Shift+Tab also move focus into a frame, and a box
// holding typed words closes only on a key or press meant to close it
// (browser/AGENTS.md, "Typed words survive").
//
// The maintainer asked that the mouse press bringing the user back to a page, as from
// Fleet's side panel, leave an open thread in place. Of what goes on a press away, only
// menus go at that press, as the browser's own popovers do. A tap acts from the first.
const standIns: WeakMap<Element, () => Element | null> = new WeakMap();
export const standsFor = (control: Element, place: () => Element | null) => {
  standIns.set(control, place);
};
export const standsForPlace = (path: readonly EventTarget[]) => {
  const control = path.find((node) => node instanceof Element && standIns.has(node));
  return control instanceof Element ? (standIns.get(control)?.() ?? null) : null;
};
const pressedAt = (path: EventTarget[]): EventTarget[] => {
  const place = standsForPlace(path);
  if (!place) return path;
  const at: EventTarget[] = [];
  for (let node = place as Node | null; node; node = renderedParent(node))
    at.push(node);
  return [...at, ...path];
};
const pressable = (path: EventTarget[]) =>
  path.some((node) => node instanceof Element && node.matches(PRESSES));
const stillRuns = (node: EventTarget) =>
  node instanceof Element && browserScrolls(node);
type Away = (path: EventTarget[]) => boolean;
type Dismiss = (path: EventTarget[], from: EventTarget[]) => void;
/** `onPressAway` for a surface that is a menu while `menu` says so. A touch that puts a
 *  menu away presses nothing else, since the finger hides what is under it. A mouse or a
 *  pen points at what it presses, so its press goes through. The browser or the kit
 *  closes a menu with no `dismiss`. */
export const onMenuPressAway = (
  away: Away,
  dismiss: Dismiss | null,
  menu: () => boolean = () => true,
) =>
  onPress((start, begun) => {
    const from = pressedAt(begun);
    if (start.button !== 0 || !away(from)) return null;
    const isMenu = menu();
    // Read as the press begins, before it brings focus in (dom/user-inputs.js).
    if (!isMenu && start.pointerType === "mouse" && !document.hasFocus()) return null;
    if (start.pointerType === "touch" && begun.some(stillRuns)) return null;
    const claims = start.pointerType === "touch" && isMenu;
    if (claims) claimReleaseClick();
    if (!dismiss) return null;
    return (end, completed) => {
      const at = end.composedPath();
      const path = pressedAt(at);
      const released = end.type === "pointerup" || end.type === "click";
      if (!(claims ? released : completed) || !away(path)) return;
      const now = pressing();
      if (
        now &&
        end.type === "pointerup" &&
        start.pointerType !== "mouse" &&
        pressable(at)
      )
        now.atClick.push(() => dismiss(path, from));
      else dismiss(path, from);
    };
  });
export const onPressAway = (away: Away, dismiss: Dismiss) =>
  onMenuPressAway(away, dismiss, () => false);

/** Hears the user's presses and widgets' holds for as long as the root stands. */
export const pressLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const registry = yield* AtomRegistry.AtomRegistry;
    const underWay = () => registry.get(pressAtom);
    const runAtClick = ({ atClick }: Press) => {
      for (const run of atClick.splice(0)) run();
    };
    const overPress = (ended: Press) => {
      if (underWay() !== ended) return;
      runAtClick(ended);
      presses.set(IDLE);
      for (const over of ended.overs) over();
    };
    const overSoon = (ended: Press) => setTimeout(() => overPress(ended));
    const endPress = (event: Event, completed: boolean) => {
      const ended = underWay();
      if (!ended) return;
      if (!ended.released) {
        ended.released = true;
        const accepted = completed && !ended.clickClaimed;
        for (const end of ended.ends) {
          const over = end(event, accepted);
          if (over) ended.overs.push(over);
        }
      }
      if (!completed || ("pointerType" in event && event.pointerType === "mouse"))
        overSoon(ended);
      else presses.set({ ...registry.get(presses.atom), held: false });
    };
    const capture = { capture: true, passive: true, signal };
    const clickEvents: readonly ("click" | "auxclick")[] = ["click", "auxclick"];
    for (const type of clickEvents)
      window.addEventListener(
        type,
        (event) => {
          const now = underWay();
          if (!now || !event.isTrusted || pressIsKeyboardActivation(event)) return;
          if (type === "click") endPress(event, true);
          presses.set({ ...registry.get(presses.atom), owed: false });
          runAtClick(now);
          if (now.released) overSoon(now);
        },
        capture,
      );
    // A tap that stands the user on a block reveals its control before the tap's click
    // is aimed, so the click lands on a control the press never touched. So a toolbar of
    // marks (`.lf-mark-bar`, or a lone mark that is its own, `data-lf-bar`) or a block's
    // control (`data-lf-control-for`, records/block-controls.js) that a tap reveals under
    // the finger takes only a click whose press began on it; Enter's click carries no
    // press. A mouse press that began elsewhere clicks no mark, so a toolbar always shown
    // loses no press to it.
    const judgeClick = (event: MouseEvent) => {
      if (pressIsKeyboardActivation(event)) return;
      const now = underWay();
      const revealed = event
        .composedPath()
        .find(
          (node): node is Element =>
            node instanceof Element &&
            node.matches(".lf-mark-bar, [data-lf-bar], [data-lf-control-for]"),
        );
      const claimed = now?.clickClaimed && event.isTrusted;
      if (!claimed && !(revealed && !now?.path.includes(revealed))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    document.addEventListener(
      "mousedown",
      (event) => {
        if (!event.isTrusted || !underWay()?.clickClaimed) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true, signal },
    );
    document.addEventListener("click", judgeClick, { capture: true, signal });
    document.addEventListener("dblclick", judgeClick, { capture: true, signal });
    hearInputs(
      (event) => {
        const now = underWay();
        if (event.type === "blur") endPress(event, false);
        else if (!now?.released) return;
        else if (event.type === "keydown") overPress(now);
        else overSoon(now);
      },
      signal,
      ["keydown", "input", "wheel", "touchstart", "blur"],
    );
    window.addEventListener(
      "pointerdown",
      (event) => {
        if (!event.isPrimary) return;
        const before = underWay();
        if (before) {
          // The press before is over as this one begins: one still owed its click, or one
          // whose release never came, as one let go off a window that never heard it,
          // which ends here as one that did not complete.
          endPress(event, false);
          overPress(before);
        }
        const begun: Press = {
          start: event,
          path: event.composedPath(),
          ends: [],
          overs: [],
          atClick: [],
          released: false,
          clickClaimed: false,
        };
        presses.set({ press: begun, held: true, owed: true });
      },
      capture,
    );
    // A release the window never heard, as after a native drag in WebKit, shows as the
    // pointer moving with no button down.
    window.addEventListener(
      "pointermove",
      (event) => {
        if (event.buttons === 0 && event.pointerId === underWay()?.start.pointerId)
          endPress(event, false);
      },
      capture,
    );
    const pointerEnds: readonly ("pointerup" | "pointercancel")[] = [
      "pointerup",
      "pointercancel",
    ];
    for (const type of pointerEnds)
      window.addEventListener(
        type,
        (event) => {
          if (event.pointerId === underWay()?.start.pointerId)
            endPress(event, type === "pointerup");
        },
        capture,
      );
    window.addEventListener("contextmenu", (event) => endPress(event, false), capture);
    document.addEventListener(
      HOLD,
      (event) => {
        const count = (by: number) => widgetHolds.set(widgetHolds.peek() + by);
        const ended = () => count(-1);
        count(1);
        Promise.resolve(event.complete).then(ended, ended);
      },
      { signal },
    );
  }),
);
