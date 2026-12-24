/* The presses Leaf takes from the page. At each press the claim asks, in order, for what
 * takes it: Draw mode or Capture area, Design mode, the armed aim (aim.js), and page
 * search's marked match (page-search.js). A press none of them takes is the page's.
 *
 * What takes a press takes all of it, whatever mode ends meanwhile, so the page under the
 * pointer never acts on part of one: its pointer events, the mouse events its release
 * brings, and the second press of a double click, whose first may have ended the mode that
 * claimed it. A keyboard's activation of a control is no part of a press and always
 * passes: eating one once lost a Ctrl+Enter on the box a stroke had just opened.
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
import { pageModeStands } from "../../dom/page-modes.js";
import { pressHolds } from "../../dom/press.js";
import { registered } from "../../lib/effect-helpers.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { offlineInteractive } from "../../state/context.js";
import { setRuntimeRootAttribute } from "../../state/root-state.js";
import { Aim } from "./aim.js";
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

// What takes a press: a drag, which hears each of its pointer events, or a click, which
// acts as the press ends.
type Claim =
  | Readonly<{ drags: true; hear: (event: PointerEvent) => void }>
  | Readonly<{ drags: false; act: () => void }>;

const ROOT_MARK = {
  "capture-area": "data-lf-capture-area",
  draw: "data-lf-draw-mode",
} as const;
type PointerMode = keyof typeof ROOT_MARK;
const pointerMode = Atom.make((get): PointerMode | null =>
  pageModeStands(get, "capture-area")
    ? "capture-area"
    : pageModeStands(get, "draw")
      ? "draw"
      : null,
);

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
    const registry = yield* AtomRegistry.AtomRegistry;
    const aim = yield* Aim;
    const draw = yield* Draw;
    const finder = yield* PageFinder;
    const area = yield* PubSub.unbounded<AreaPointer>();
    yield* Effect.addFinalizer(() => PubSub.shutdown(area));
    const mode = () => registry.get(pointerMode);
    const drags: Record<PointerMode, Claim> = {
      draw: { drags: true, hear: draw.hear },
      "capture-area": {
        drags: true,
        hear: ({ type, clientX: x, clientY: y }) =>
          PubSub.publishUnsafe(area, { type: type as AreaPointer["type"], x, y }),
      },
    };
    const clicks = (act: (() => void) | null): Claim | null =>
      act && !offlineInteractive ? { drags: false, act } : null;

    // The press under way, or the last one, and the one before it.
    let claim: Claim | null = null;
    let before: Claim | null = null;

    const pointer = (event: PointerEvent) => {
      const standing = mode();
      if (event.type === "pointerdown") {
        if (!event.isPrimary) {
          if (standing === "draw") draw.hear(event);
          return;
        }
        before = claim;
        if (!standing) claim = clicks(aim.press(event));
        else claim = event.button === 0 && outside(event) ? drags[standing] : null;
        // The browser shows the cursor of the element that holds the pointer.
        if (claim?.drags)
          (
            elementFromPointAcross(event.clientX, event.clientY) ??
            document.documentElement
          ).setPointerCapture(event.pointerId);
      }
      if (claim && pressHolds(event)) {
        if (claim.drags) {
          take(event);
          claim.hear(event);
        }
        // Its default is left alone, since canceling a pointerdown's takes the click away.
        else if (event.type !== "pointermove") event.stopPropagation();
      } else if (standing === "capture-area" && outside(event)) take(event);
    };
    const mouse = (event: MouseEvent) => {
      if (pressIsKeyboardActivation(event)) return;
      const standing = mode();
      if (!claim && !standing) {
        if (event.type === "mousedown")
          claim =
            event.detail > 1 && before && !before.drags
              ? before
              : clicks(onMarkedMatch(event) ? finder.choose : null);
        else if (event.type === "click") claim = clicks(aim.press(event));
      }
      if (claim ? claim.drags : standing === "capture-area" && outside(event))
        return take(event);
      if (!claim || claim.drags) return;
      if (["mousedown", "click", "auxclick"].includes(event.type))
        event.preventDefault();
      event.stopPropagation();
      if (event.type === "click") claim.act();
    };
    const touch = (event: TouchEvent) => {
      if (!outside(event)) return;
      // Chromium could take the touch for a fling, which consumes the next tap.
      if (mode() === "capture-area") take(event);
      else if (onSlider(event)) event.preventDefault();
    };

    const signal = yield* Effect.abortSignal;
    for (const type of POINTER_EVENTS)
      document.addEventListener(type, pointer, { capture: true, signal });
    for (const type of MOUSE_EVENTS)
      document.addEventListener(type, mouse, { capture: true, signal });
    // The root says which mode stands, for its touch-action. A touch listener that may
    // cancel holds every scroll for the main thread, so it listens only while one does.
    const root = document.documentElement;
    let marked: PointerMode | null = null;
    const follow = (standing: PointerMode | null) => {
      if (standing === marked) return;
      if (marked) setRuntimeRootAttribute(root, ROOT_MARK[marked], null);
      if (standing) setRuntimeRootAttribute(root, ROOT_MARK[standing], "");
      const options = { capture: true, passive: false };
      if (standing) document.addEventListener("touchstart", touch, options);
      else document.removeEventListener("touchstart", touch, options);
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
