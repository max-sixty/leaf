/* The page's pointer while a pointer mode stands: Draw mode or Capture area
 * (dom/page-modes.js). One owner for the document's life, so a claim outlives the mode
 * that made it, as Escape during a drag ends Capture area while the press still owes
 * its release.
 *
 * A primary press that begins outside Leaf's own surfaces while one stands is the
 * mode's for the whole press (dom/press.js, `pressRecords`): each of its events, and the
 * compatibility mouse events its release owes the page, stop here, so the page under
 * the pointer doesn't act on them; a keyboard's activation is never one of them
 * (base/pointer.js). Eating that silently once lost the user's press: Ctrl+Enter on the
 * box a stroke had just opened sent nothing. The element under the press holds the
 * pointer until it lifts, since the browser shows the cursor of the element holding the
 * pointer, and that element wears the crosshair (composing/aim.js), inside a widget's
 * tree where the press landed in one. A timer can't delimit the claim: its work may
 * outlive the next tap.
 *
 * Draw mode lasts while the user moves about the page, so it takes only its presses: the
 * page still hears the pointer hover, and a second finger, which makes the touch a pan
 * or a zoom, the browser's (chrome.css). Capture area claims the page's input while it
 * stands, as its keys do: every other pointer event outside Leaf's surfaces too, after
 * which the crosshair is read again, since the claim keeps the move from the aim; and
 * each touch's start, which Chromium could otherwise take for a fling that consumes the
 * next tap, held only while capture stands, since a touch listener that may cancel holds
 * every scroll for the main thread. While a mode stands the root says which
 * (`data-lf-draw-mode`, `data-lf-capture-area`), for its touch-action, and as one comes
 * or goes the crosshair is read again.
 *
 * Each mode hears its press from here: Draw mode's strokes (composing/drawing.js) as
 * each event dispatches, a second finger's landing included, since its ink follows the
 * pointer in the event's own task; Capture area's view through a Subscription to
 * `area` (composing/capture-area.js). */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Layer,
  PubSub,
  Stream,
} from "/vendor/effect-ui.js";
import { pageModeStands } from "../../dom/page-modes.js";
import { pressHolds, pressRecords } from "../../dom/press.js";
import { pressIsKeyboardActivation } from "../../base/pointer.js";
import { setRuntimeRootAttribute } from "../../state/root-state.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";

/** An event of the press Capture area claimed. */
export type AreaPointer = Readonly<{
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel";
  id: number;
  x: number;
  y: number;
}>;

/** What the claim tells Capture area's view: each event of the press it claimed. */
export class PointerClaim extends Context.Service<
  PointerClaim,
  Readonly<{ area: Stream.Stream<AreaPointer> }>
>()("leaf/PointerClaim") {}

// The pointer mode standing: Capture area, which nests in Design mode and replaces Draw
// mode, or Draw mode.
const standingMode = Atom.make((get) =>
  pageModeStands(get, "capture-area")
    ? ("area" as const)
    : pageModeStands(get, "draw")
      ? ("draw" as const)
      : null,
);
const ROOT_MARK = { area: "data-lf-capture-area", draw: "data-lf-draw-mode" } as const;
const POINTER_EVENTS = [
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
] as const;
const MOUSE_EVENTS = ["mousedown", "mouseup", "click", "dblclick", "auxclick"] as const;

const claim = (event: Event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};
const outside = (event: Event) => !leafSurface(event.composedPath()[0]);

/** The claim, for as long as the document stands: Draw mode's strokes hear their events
 *  through `stroke`, and a pointer mode coming or going, or a move Capture area claimed
 *  off its press, reads the crosshair again through `crosshair`. */
export const pointerClaimLayer = ({
  stroke,
  crosshair,
}: {
  stroke: (event: PointerEvent) => void;
  crosshair: () => void;
}) =>
  Layer.effect(
    PointerClaim,
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const area = yield* PubSub.unbounded<AreaPointer>();
      const claimed = pressRecords<true>();
      const mode = () => registry.get(standingMode);

      const pointer = (event: PointerEvent) => {
        const standing = mode();
        const held = Boolean(claimed.kept()) && pressHolds(event);
        if (event.type === "pointerdown") {
          if (!standing) return;
          if (!event.isPrimary) {
            if (standing === "draw") stroke(event);
            return;
          }
          if (event.button !== 0 || !outside(event)) return;
          claimed.keep(event, true);
          (
            elementFromPointAcross(event.clientX, event.clientY) ??
            document.documentElement
          ).setPointerCapture(event.pointerId);
        } else if (!held && !(standing === "area" && outside(event))) return;
        claim(event);
        if (standing === "draw") stroke(event);
        else if (standing === "area" && (held || event.type === "pointerdown"))
          PubSub.publishUnsafe(area, {
            type: event.type as AreaPointer["type"],
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          });
        else if (standing === "area" && event.type === "pointermove") crosshair();
      };
      const mouse = (event: MouseEvent) => {
        if (pressIsKeyboardActivation(event)) return;
        if (claimed.kept() || (mode() === "area" && outside(event))) claim(event);
      };
      const touch = (event: TouchEvent) => {
        if (outside(event)) claim(event);
      };

      let marked: keyof typeof ROOT_MARK | null = null;
      const follow = (standing: keyof typeof ROOT_MARK | null) => {
        if (standing === marked) return;
        const root = document.documentElement;
        if (marked) setRuntimeRootAttribute(root, ROOT_MARK[marked], null);
        if (marked === "area")
          document.removeEventListener("touchstart", touch, { capture: true });
        if (standing) setRuntimeRootAttribute(root, ROOT_MARK[standing], "");
        if (standing === "area")
          document.addEventListener("touchstart", touch, {
            capture: true,
            passive: false,
          });
        marked = standing;
        crosshair();
      };

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          for (const type of POINTER_EVENTS)
            document.addEventListener(type, pointer, { capture: true });
          for (const type of MOUSE_EVENTS)
            document.addEventListener(type, mouse, { capture: true });
          return registry.subscribe(standingMode, follow, { immediate: true });
        }),
        (unfollow) =>
          Effect.sync(() => {
            unfollow();
            follow(null);
            for (const type of POINTER_EVENTS)
              document.removeEventListener(type, pointer, { capture: true });
            for (const type of MOUSE_EVENTS)
              document.removeEventListener(type, mouse, { capture: true });
          }),
      );
      yield* Effect.addFinalizer(() => PubSub.shutdown(area));
      return PointerClaim.of({ area: Stream.fromPubSub(area) });
    }),
  );
