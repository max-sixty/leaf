/* The presses Leaf takes from the page. At each press the claim asks, in order, for what
 * takes it: Draw mode or Capture area, Design mode, the armed aim (aim.js), and page
 * search's marked match (page-search.js). A press none of them takes is the page's. A press
 * of the aim's that drags (dom/press.js, `pressDragged`) draws from where it began in place
 * of its click.
 *
 * What takes a press takes all of it, whatever mode ends meanwhile, so the page under the
 * pointer never acts on part of one: its pointer events, the mouse events its release
 * brings, and the second press of a double click, which does nothing but let what the
 * first began finish. So does a later press on something of Leaf's that the first drew or
 * uncovered, on what a link of the page's brought there, or on a toggle of Leaf's, whoever
 * took the first. The claim ends with its press, and a press the browser takes away, as when the
 * window loses focus, ends the stroke or the area drawn with it. Mouse events with no
 * press before them are asked about as that press would have been. A keyboard's activation
 * of a control is no part of a press and always passes: eating one once lost a Ctrl+Enter
 * on the box a stroke had just opened. A click in Draw mode on a box that takes words goes
 * to write there: the caret lands as the press is released, which ends the mode, and the
 * rest of the press is the box's.
 *
 * Draw mode takes only its presses, so the page still hears the pointer hover, and a second
 * finger makes the touch a pan or a zoom, the browser's (chrome.css). Capture area takes
 * every pointer event outside Leaf's surfaces while it stands. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Layer,
  PubSub,
  Stream,
} from "/vendor/effect-ui.js";
import { eventSource, pressIsKeyboardActivation } from "../../base/pointer.js";
import { invalidate } from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { PRESSES } from "../../dom/control-selectors.js";
import { focusDestination } from "../../dom/focus.js";
import { isPageModeActive } from "../../dom/page-modes.js";
import {
  claimReleaseClick,
  onPress,
  pressDragged,
  pressHolds,
  pressing,
} from "../../dom/press.js";
import { hearInputs } from "../../dom/user-inputs.js";
import { registered } from "../../lib/effect-helpers.js";
import { closestAcross } from "../../shared/shadow-tree.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { DocumentConfig } from "../../state/context.js";
import { setRuntimeRootAttribute } from "../../state/root-state.js";
import { isDesignModeActive } from "../design-mode.js";
import { Aim, pointerMoved } from "./aim.js";
import { box, CommentBox } from "./box.js";
import { Draw } from "./drawing.js";
import { onMarkedMatch, PageFinder } from "./page-search.js";

/** An event of the press Capture area claimed. */
export type AreaPointer = Readonly<{
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel";
  x: number;
  y: number;
}>;

/** What the claim tells Capture area's view: each event of the press it claimed. */
export class PointerClaim extends Context.Service<
  PointerClaim,
  Readonly<{ area: Stream.Stream<AreaPointer> }>
>()("leaf/PointerClaim") {}

// What takes a press: a drag, which hears each of its pointer events until the press ends
// or the browser takes it away, or a click, which acts as the press ends unless it `draws`
// and has dragged by then.
type Click = Readonly<{ act: () => void; draws?: boolean }>;
type Claim =
  | Readonly<{ drags: true; hear: (event: PointerEvent) => void; cancel: () => void }>
  | (Readonly<{ drags: false }> & Click);

const ROOT_MARK = {
  "capture-area": "data-lf-capture-area",
  draw: "data-lf-draw-mode",
} as const;
type PointerMode = keyof typeof ROOT_MARK;
const pointerMode = Atom.make((get): PointerMode | null =>
  isPageModeActive(get, "capture-area")
    ? "capture-area"
    : isPageModeActive(get, "draw")
      ? "draw"
      : null,
);

// A later press of a double or triple click that does nothing.
const SPENT: Claim = { drags: true, hear: () => {}, cancel: () => {} };
// How soon after a tap, and how near it in CSS pixels, another makes the two a double one.
const DOUBLE_TAP_MS = 500;
const DOUBLE_TAP_SLOP = 24;

const POINTER_EVENTS = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
] as const;
const MOUSE_EVENTS = ["mousedown", "mouseup", "click", "dblclick", "auxclick"] as const;

const take = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};
// What a press falls on: a control Leaf drew, in its chrome or in a widget, a link the
// page wrote, or the rest of either. The rest of the page is one place, its own toggles
// included, since a press may move a page on to its next slide or redraw what it fell on,
// and the next is meant for what stands there: people flick a before-and-after toggle to
// compare. A link moves the page under the pointer instead.
const placeOf = (event: Event) => {
  const at = eventSource(event);
  const press = closestAcross(at, PRESSES);
  if (inChrome(at)) return press ?? "chrome";
  return press?.matches("[data-lf-offer], a[href]") ? press : "page";
};
// The second press of a double one would undo the first. A menu's button may be pressed
// too, as a filter's is while it hides rows, and what its press turns on is the menu.
// Resolve turns into Reopen where it stands.
const toggles = (on: Element | string) =>
  on instanceof Element &&
  on.matches(
    "[aria-pressed]:not([popovertarget]), [aria-checked], [data-lf-carry=resolution]",
  );
// A control its first press drew afresh is the same one by its key (records/form-preservation.js), so
// a second press on Next steps again. One that runs a command, as Resolve does, would
// act on the thread that came into its place.
const CARRY = "data-lf-carry";
const samePlace = (first: Element | string | null, on: Element | string) =>
  first === on ||
  (first instanceof Element &&
    on instanceof Element &&
    on.hasAttribute(CARRY) &&
    on.getAttribute(CARRY) === first.getAttribute(CARRY) &&
    !on.hasAttribute("data-lf-command"));
const outside = (event: Event) => !leafSurface(event.composedPath()[0]);
// A finger on a slider moves it from its touch events, whatever becomes of its pointer's.
const onSlider = (event: Event) => {
  const at = eventSource(event);
  return at instanceof Element && at.matches("input[type=range]");
};

/** The claim, for as long as the document stands. */
export const pointerClaimLayer = Layer.effect(
  PointerClaim,
  Effect.gen(function* () {
    const config = yield* DocumentConfig;
    const registry = yield* AtomRegistry.AtomRegistry;
    const aim = yield* Aim;
    const comment = yield* CommentBox;
    const draw = yield* Draw;
    const finder = yield* PageFinder;
    const area = yield* PubSub.unbounded<AreaPointer>();
    yield* Effect.addFinalizer(() => PubSub.shutdown(area));
    const mode = () => registry.get(pointerMode);
    const tellArea = (event: AreaPointer) => PubSub.publishUnsafe(area, event);
    // A finger's `mousedown` is still to come, and puts the caret where it tapped.
    const write = (field: Element) => {
      current!.claim = null;
      const end = "value" in field ? String(field.value).length : 0;
      focusDestination(field, "press", { caret: [end, end] });
    };
    const drags = {
      draw: {
        drags: true,
        hear: (event) => draw.hear(event, write),
        cancel: draw.cancel,
      },
      "capture-area": {
        drags: true,
        hear: ({ type, clientX: x, clientY: y }) =>
          tellArea({ type: type as AreaPointer["type"], x, y }),
        cancel: () => tellArea({ type: "pointercancel", x: 0, y: 0 }),
      },
    } satisfies Record<PointerMode, Claim>;
    const clicks = (click: Click | null): Claim | null =>
      click && !config.offlineInteractive ? { drags: false, ...click } : null;

    // What takes a press, asked as it begins.
    const taking = (event: MouseEvent, standing: PointerMode | null): Claim | null =>
      standing
        ? event.button === 0 && outside(event)
          ? drags[standing]
          : null
        : clicks(
            aim.press(event) ?? (onMarkedMatch(event) ? { act: finder.choose } : null),
          );
    // The press under way and what took it. Only the mouse events tell of a press with no
    // primary `pointer`, as Safari calls a finger's while it holds back the last one's
    // release. Such a press is forgotten as the next begins.
    let current: { claim: Claim | null; pointer: boolean; done: boolean } | null = null;
    // Whether the press before it was taken.
    let lastClaimed = false;
    // What the first press of a double or triple click fell on. Held weakly, since a
    // revision may take it away before the next press.
    let first: WeakRef<Element> | string | null = null;
    const firstPlace = () =>
      first instanceof WeakRef ? (first.deref() ?? null) : first;
    let finger = false;
    let tapped: Readonly<{ x: number; y: number; at: number }> | null = null;
    // Whether a press is a later one of a double click. A finger's is told by its click
    // before it, with no key between, not by its count: Safari leaves out the first tap's
    // click when the second comes fast, or sends it after the second's.
    const later = (event: MouseEvent) =>
      finger
        ? tapped !== null &&
          event.timeStamp - tapped.at < DOUBLE_TAP_MS &&
          Math.hypot(event.clientX - tapped.x, event.clientY - tapped.y) <
            DOUBLE_TAP_SLOP
        : event.detail > 1 && first !== null;
    const finish = () => {
      if (current) lastClaimed = current.claim !== null;
      current = null;
    };
    const begin = (event: MouseEvent, standing: PointerMode | null) => {
      finish();
      const pointer = event.type === "pointerdown";
      // One that puts a menu away (dom/press.js, `onMenuPressAway`) is no mode's, and
      // the next tap starts a click of its own.
      const spent = pressing()?.clickClaimed;
      if (spent) first = null;
      const claim = spent ? null : taking(event, standing);
      return (current = { claim, pointer, done: false });
    };

    // The browser shows the cursor of the element that holds the pointer.
    const hold = ({ clientX, clientY, pointerId }: PointerEvent) =>
      (
        elementFromPointAcross(clientX, clientY) ?? document.documentElement
      ).setPointerCapture(pointerId);

    const pointer = (event: PointerEvent) => {
      const standing = mode();
      if (event.type === "pointerdown") {
        finger = event.pointerType === "touch";
        if (!event.isPrimary) {
          // A second finger makes the touch a pan or a zoom, which doesn't always cancel
          // the first one's pointer.
          if (standing === "draw") draw.cancel();
          if (pressing()?.released) finish();
          return;
        }
        const { claim } = begin(event, standing);
        if (claim?.drags) hold(event);
      }
      let claim = current?.pointer && pressHolds(event) ? current.claim : null;
      if (claim) {
        if (
          !claim.drags &&
          claim.draws &&
          event.type !== "pointercancel" &&
          pressDragged(event)
        ) {
          const { start } = pressing()!;
          claim = current!.claim = drags.draw;
          hold(start);
          claim.hear(start);
        }
        if (claim.drags) {
          take(event);
          if (event.type !== "pointercancel") claim.hear(event);
        }
        // Its default is left alone, since canceling a pointerdown's takes the click away.
        else if (event.type !== "pointermove") event.stopPropagation();
      } else if (
        standing === "capture-area" &&
        outside(event) &&
        !pressing()?.clickClaimed
      ) {
        take(event);
        invalidate(pointerMoved);
      }
    };
    const mouse = (event: MouseEvent) => {
      if (pressIsKeyboardActivation(event)) return;
      const standing = mode();
      const begins =
        event.type === "mousedown"
          ? !current?.pointer || current.done
          : event.type === "click" && (!current || current.done);
      const press = begins ? begin(event, standing) : current;
      let claim = press?.claim ?? null;
      if (!claim && pressing()?.clickClaimed) return;
      const on = placeOf(event);
      const again = later(event);
      if (event.type === "mousedown" && !again)
        first = on instanceof Element ? new WeakRef(on) : on;
      // Design mode leaves a press on words to the browser, and Safari gives a link the
      // click of a tap on the words beside it.
      if (!claim && !standing && event.type === "click" && isDesignModeActive())
        claim = clicks(aim.press(event));
      if (
        press &&
        !claim &&
        again &&
        (lastClaimed || !samePlace(firstPlace(), on) || toggles(on)) &&
        (begins || event.type === "mousedown")
      ) {
        claim = press.claim = SPENT;
        // It is no press away from the box its first press opened, and no newer input
        // than the one taking the user there.
        claimReleaseClick();
        const at = registry.get(box.atom);
        if (at.on && at.arriving) comment.enter();
      }
      if (event.type === "click")
        tapped = finger
          ? { x: event.clientX, y: event.clientY, at: event.timeStamp }
          : null;
      if (press && (event.type === "click" || event.type === "auxclick"))
        press.done = true;
      const modes = standing === "capture-area" || (standing && event.type === "click");
      if (claim?.drags || (!claim && modes && outside(event))) return take(event);
      if (!claim) return;
      if (["mousedown", "click", "auxclick"].includes(event.type))
        event.preventDefault();
      event.stopPropagation();
      if (event.type === "click") claim.act();
    };
    const touch = (event: TouchEvent) => {
      if (!outside(event)) return;
      // Chromium could take the touch for a fling, which consumes the next tap.
      if (mode() === "capture-area") take(event);
      // A scroll box inside the page takes a finger's stroke whatever the root's
      // touch-action says. Two fingers still pan and zoom.
      else if (
        onSlider(event) ||
        (event.type === "touchmove" && event.touches.length === 1)
      )
        event.preventDefault();
    };

    yield* registered(() =>
      onPress(() => (_, completed) => {
        if (!completed && current?.pointer && current.claim?.drags)
          current.claim.cancel();
        return () => {
          if (current?.pointer) finish();
        };
      }),
    );
    const signal = yield* Effect.abortSignal;
    for (const type of POINTER_EVENTS)
      document.addEventListener(type, pointer, { capture: true, signal });
    for (const type of MOUSE_EVENTS)
      document.addEventListener(type, mouse, { capture: true, signal });
    hearInputs(() => (tapped = null), signal, ["keydown"]);
    // The root says which mode stands, for its touch-action. A touch listener that may
    // cancel holds every scroll for the main thread, so it listens only while one does.
    const root = document.documentElement;
    let marked: PointerMode | null = null;
    const follow = (standing: PointerMode | null) => {
      if (standing === marked) return;
      if (marked) setRuntimeRootAttribute(root, ROOT_MARK[marked], null);
      if (standing) setRuntimeRootAttribute(root, ROOT_MARK[standing], "");
      const options = { capture: true, passive: false };
      for (const type of ["touchstart", "touchmove"] as const)
        if (standing) document.addEventListener(type, touch, options);
        else document.removeEventListener(type, touch, options);
      marked = standing;
    };
    yield* registered(() => {
      const unfollow = registry.subscribe(pointerMode, follow, { immediate: true });
      return () => {
        unfollow();
        follow(null);
      };
    });
    return PointerClaim.of({ area: Stream.fromPubSub(area) });
  }),
);
