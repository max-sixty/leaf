/* The aim: what a press on the page would comment on, shown before the press.
 *
 * While the user holds ⌥, points in Select mode (`pointsAtTarget`) or is in Design mode,
 * the item under the pointer wears a box, and in Design mode a name
 * (annotations/design.js); while Draw mode or Capture area stands, the page shows a
 * crosshair instead. All of it is one reading, `pointed`, and `press` answers from the
 * same tests, so the box can't promise what the press doesn't do. The pointer claim
 * (pointer-claim.js) takes the press from the page. A press with ⌥ held that drags draws
 * instead (drawing.js), and until it ends the box stays on the item it began on, which the
 * drawing goes to.
 *
 * What is armed is the page rather than its items: a press where nothing can be commented
 * on does nothing, so the user never has to read the box to find out whether a press would
 * reach the page. Over a row of the margin the aim is at the element the row stands by. */
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Equal,
  Layer,
  Option,
} from "/vendor/effect-ui.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import { coarsePointer, eventSource, pointerAt } from "../../base/pointer.js";
import {
  type AtomRead,
  eventInvalidation,
  invalidate,
  invalidation,
  readAtom,
} from "../../base/state-atom.js";
import { inChrome } from "../../base/ui-marks.js";
import { spell } from "../../dom/keyboard/bindings.js";
import type { KeyRow, KeyScope } from "../../dom/keyboard/key-reading.js";
import { reportedKeys } from "../../dom/keyboard/key-scopes.js";
import { isPageModeActive } from "../../dom/page-modes.js";
import { pressHeld, pressing } from "../../dom/press.js";
import { declaredRoot } from "../../dom/shadow.js";
import { registered } from "../../lib/effect-helpers.js";
import { trackSingleAttr } from "../../shared/dom-diff.js";
import { watchModifier } from "../../shared/keys.js";
import { under } from "../../lib/composed-tree.js";
import { innermostAt } from "../../shared/shadow-tree.js";
import { aimTargetAt, captured } from "../../readings/anchor-resolution.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { pointInto } from "../../readings/anchor-line.js";
import {
  type AimPlacement,
  aimPlacement,
  paintAim,
} from "../../readings/target-paint.js";
import { DocumentConfig } from "../../state/context.js";
import { isDesignModeActive, designTarget, takesDesignPress } from "../design-mode.js";
import { Margin } from "../overlay.js";
import { pageMoved } from "../page-geometry.js";
import { capturing, CommentBox } from "./box.js";
import { pictureUnder } from "../../records/media.js";
import { aimHeld, liftedAt, pressDraws } from "./drawing.js";
import { longPressTarget } from "./long-press.js";
import { choosingTarget, pointsAtTarget, SelectMode } from "./select-mode.js";

/** Whether Draw mode or Capture area stands, which take every press on the page. */
export const pointerModeStands = (get: AtomRead) =>
  isPageModeActive(get, "draw") || isPageModeActive(get, "capture-area");
/** Whether a press on the page marks it, with no key held. */
export const pressesMarkPage = (get: AtomRead) =>
  pointerModeStands(get) || isDesignModeActive(get) || choosingTarget(get);

const AIM_MODIFIER = "Alt";
// How far the pointer goes, in CSS pixels, to be elsewhere than where it lifted a stroke
// (`liftedAt`): clear of the stroke's end and of a hand at rest.
const ELSEWHERE = 24;
/** The pointer moved: heard after the page's own listeners, since a chart says what stands
 *  under the pointer from its own, or told by the claim for a move it takes from the page. */
export const pointerMoved = invalidation();
const pointerLeft = eventInvalidation(document, "pointerout");
// Whether ⌥ aims: not in Design mode, whose own presses comment, except under Select mode.
const aims = (get: AtomRead) =>
  !pointerModeStands(get) && (!isDesignModeActive(get) || choosingTarget(get));
const showsAim = (get: AtomRead) =>
  aims(get) && (get(aimHeld.atom) || pointsAtTarget(get));

type AimTarget = NonNullable<ReturnType<typeof aimTargetAt>>;
type Pointed = Readonly<{
  /** What a press would comment on, and where the aim stands over it, or null where none
   *  of it shows. */
  target: AimTarget | null;
  placed: AimPlacement | null;
  /** The element that wears the hand of a press that comments, and the one that wears a
   *  pointer mode's crosshair. Each stands on the element rather than on `body`, since
   *  Firefox restyles every element of the page for a mark there. */
  hand: Element | null;
  crosshair: Element | null;
}>;
const NOTHING: Pointed = { target: null, placed: null, hand: null, crosshair: null };

// The page's element at a point, whatever of Leaf's stands over it, inside the shadow
// trees `elementFromPointAcross` enters.
function pageElementAt(
  x: number,
  y: number,
  root: Document | ShadowRoot,
): Element | null {
  const hit = root
    .elementsFromPoint(x, y)
    .find((at) => at.getRootNode() === root && !inChrome(at));
  const inside = hit && declaredRoot(hit);
  return (inside && pageElementAt(x, y, inside)) || hit || null;
}

type AimService = Readonly<{
  pointed: Atom.Atom<Pointed>;
  /** What a press beginning with `event` does as it ends, and whether it draws instead
   *  once it drags, or null where the press is the page's. */
  press: (event: MouseEvent) => Readonly<{ act: () => void; draws: boolean }> | null;
}>;
export class Aim extends Context.Service<Aim, AimService>()("leaf/Aim") {
  static readonly layer = Layer.effect(
    Aim,
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const registry = yield* AtomRegistry.AtomRegistry;
      const margin = yield* Margin;
      const { choose } = yield* SelectMode;
      const { commentOn } = yield* CommentBox;

      // The element of the page at `node`. A margin row stands for its target, or for what
      // it covers there, as a pin on a picture does.
      const onPage = (node: Element | null) => {
        if (!node || !inChrome(node)) return node;
        const target = margin.marginTargetAt(node);
        if (!target || inChrome(target)) return null;
        const { x, y } = pointerAt();
        const covered = pageElementAt(x, y, document);
        return covered && under(covered, target) ? covered : target;
      };
      // What an armed press at the pointer comments on, with the element hit. It asks the
      // page rather than the press, since the two can answer differently on an edge two
      // boxes share, and the user presses on what the box marks.
      const armedTarget = (get: AtomRead, hit: Element | null) => {
        const at = isDesignModeActive(get) ? hit : onPage(hit);
        const target =
          at && (isDesignModeActive(get) ? designTarget(at, margin) : aimTargetAt(at));
        return target ? { target, at } : null;
      };

      const pointed = Atom.make((get): Pointed => {
        for (const move of [pageMoved, pointerMoved, pointerLeft]) get<unknown>(move);
        const { x, y } = pointerAt();
        const pointerMode = pointerModeStands(get);
        const design = isDesignModeActive(get);
        const shows = showsAim(get);
        const held = get(longPressTarget);
        if (held)
          return {
            ...NOTHING,
            target: held,
            placed: aimPlacement(held.element, held.surface),
          };
        const start = !pointerMode && pressDraws(get) && pressing()?.start;
        if (start) {
          const stood = Option.getOrElse(get.self<Pointed>(), () => NOTHING);
          if (stood.crosshair) return stood;
          // The pointer can have left the item before the press is a drag.
          const crosshair = elementFromPointAcross(start.clientX, start.clientY);
          const target = armedTarget(get, crosshair)?.target ?? null;
          const placed = target && aimPlacement(target.element, target.surface);
          return { target, placed, hand: null, crosshair };
        }
        if (x < 0 || !(pointerMode || design || shows)) return NOTHING;
        if (pointerMode) {
          // A press shows the cursor of the element it began on, which holds the pointer
          // (pointer-claim.js).
          if (pressHeld(get))
            return Option.getOrElse(get.self<Pointed>(), () => NOTHING);
          const at = elementFromPointAcross(x, y);
          const on = at && !leafSurface(pictureUnder(get, at));
          return { ...NOTHING, crosshair: on ? at : null };
        }
        if (capturing(get)) return NOTHING;
        // A finger doesn't hover: its last tap is not where it stands.
        if (coarsePointer.matches && !get(aimHeld.atom)) return NOTHING;
        const hit = document.elementFromPoint(x, y);
        const inner = elementFromPointAcross(x, y);
        const target = shows
          ? (armedTarget(get, inner)?.target ?? null)
          : designTarget(innermostAt(hit, x, y), margin);
        if (!target) return NOTHING;
        return {
          target,
          placed: aimPlacement(target.element, target.surface),
          hand: inner,
          crosshair: null,
        };
      }).pipe(Atom.withEquality(Equal.equals));

      const paintHand = trackSingleAttr(RUNTIME_PAINT_ATTRIBUTE.overItem);
      const paintCrosshair = trackSingleAttr(RUNTIME_PAINT_ATTRIBUTE.crosshair);
      yield* registered(() =>
        registry.subscribe(
          pointed,
          ({ placed, hand, crosshair }) => {
            paintHand(hand);
            paintCrosshair(crosshair);
            paintAim(placed);
          },
          { immediate: true },
        ),
      );
      const signal = yield* Effect.abortSignal;
      document.addEventListener(
        "pointermove",
        (event) => {
          Atom.batch(() => {
            // A page loaded under a held key hears no keydown.
            if (!config.offlineInteractive)
              aimHeld.set(event.getModifierState(AIM_MODIFIER));
            invalidate(pointerMoved);
            const at = registry.get(liftedAt.atom);
            if (
              at &&
              Math.hypot(event.clientX - at[0], event.clientY - at[1]) > ELSEWHERE
            )
              liftedAt.set(null);
          });
        },
        { signal },
      );
      if (!config.offlineInteractive) yield* holdModifier;

      return Aim.of({
        pointed,
        press: (event) => {
          const source = eventSource(event);
          // ⌥ and a drag draws on an enlarged picture too, and a click there is no aim.
          if (pictureUnder(readAtom, source) !== source)
            return event.getModifierState(AIM_MODIFIER)
              ? { act: () => {}, draws: event.button === 0 }
              : null;
          const choosing = choosingTarget(readAtom);
          if (!choosing && takesDesignPress(source, margin)) {
            const target = captured(designTarget(source, margin));
            return { act: () => target && commentOn(target), draws: false };
          }
          const on = isDesignModeActive()
            ? designTarget(source, margin)
            : onPage(event.target instanceof Element ? event.target : null);
          const takes = choosing || event.getModifierState(AIM_MODIFIER);
          if (!aims(readAtom) || !takes || !on) return null;
          const { x, y } = pointerAt();
          const found = armedTarget(readAtom, elementFromPointAcross(x, y));
          const target = found && captured(found.target);
          const draws = !choosing && event.button === 0 && !leafSurface(source);
          if (!target) return { act: () => {}, draws };
          // The row pressed inside a target taller than the window, where its comment
          // stands. A drawing's part already names where on the picture it is.
          const point = target.anchor.part ? null : pointInto(target.element, found.at);
          const pressed = { ...target, point };
          return { act: () => (choosing ? choose : commentOn)(pressed), draws };
        },
      });
    }),
  );
}

const holdModifier = registered(() =>
  watchModifier(
    (event) => (event.key === AIM_MODIFIER ? event.type === "keydown" : aimHeld.peek()),
    aimHeld.set,
  ),
);
/** The aim's rows among the keys. They bind no key: the pointer's press answers them. */
export const AimKeys = reportedKeys(
  "AimKeys",
  Atom.make((get): readonly KeyScope[] => {
    const press = (command: string, title: string, how: string): KeyRow => ({
      command,
      title,
      keys: [],
      label: `${spell(AIM_MODIFIER)} ${how}`,
      does: aims(get) ? "browser" : "unavailable",
    });
    const rows = [
      press("aim.comment", "Comment under the pointer", "click"),
      press("aim.draw", "Draw on the page", "drag"),
    ];
    return [{ scope: "page", stands: "page", title: null, rows }];
  }).pipe(Atom.withEquality(Equal.equals)),
  () => null,
);
