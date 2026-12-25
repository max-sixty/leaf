/* This module owns captured presses for modifier aim, Design mode, and the target
 * picker, together with their synchronous aim and crosshair paint and what the Design
 * label names (`inspected`; annotations/design.js). Each claims a complete press before
 * authored controls can act on it. */
import { Atom, AtomRegistry, Effect, Equal, Layer } from "/vendor/effect-ui.js";
import { designName } from "../../base/design-readings.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../../base/page-paint.js";
import {
  coarsePointer,
  eventSource,
  pointerAt,
  pressIsKeyboardActivation,
} from "../../base/pointer.js";
import {
  type AtomRead,
  createStateAtom,
  invalidate,
  invalidation,
  readAtom,
  type StateReading,
} from "../../base/state-atom.js";
import type { AimPlacement } from "../../readings/target-paint.js";
import { inChrome } from "../../base/ui-marks.js";
import { WORKS } from "../../dom/control-selectors.js";
import { spell } from "../../dom/keyboard/bindings.js";
import { declareKeys } from "../../dom/keyboard/outside-keys.js";
import { pageModeStands } from "../../dom/page-modes.js";
import { declaredRoot } from "../../dom/shadow.js";
import { registered } from "../../lib/effect-helpers.js";
import { keepsOnOne } from "../../lib/keeps.js";
import { watchModifier } from "../../lib/keys.js";
import { closestAcross, innermostAt, under } from "../../lib/shadow-tree.js";
import { aimTargetAt, captured } from "../../readings/anchor-resolution.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { pointInto } from "../../readings/pointed-place.js";
import { paintAim } from "../../readings/target-paint.js";
import { designStands, designTarget, takesDesignPress } from "../design-mode.js";
import { Margin, type MarginService } from "../overlay.js";
import { pageMoved } from "../page-geometry.js";
import { commentOnTarget } from "./box-acts.js";
import { chooseTarget, choosingTarget } from "./select-mode.js";

type AimTarget = NonNullable<ReturnType<typeof aimTargetAt>>;
type ClaimedPress =
  | { designMode: AimTarget | null; aim?: never; choosing?: never; continuing?: never }
  | { aim: AimTarget | null; choosing: boolean; designMode?: never; continuing?: never }
  | { continuing: ClaimedPress; designMode?: never; aim?: never; choosing?: never };

type Inspected = {
  readonly name: string;
  readonly placed: AimPlacement;
};
const named = createStateAtom<Inspected | null>(null);
/** What the aim marks while Design mode stands: its name and where the aim stands
 *  (readings/target-paint.js, `paintAim`), which each refresh writes
 *  (`aimOver`) and Design mode's label draws (annotations/design.js). */
export const inspected: StateReading<Inspected | null> = named;
// While ⌥ is held the page shows what a click would take — the item under
// the pointer wears the aim's box (`aimOver`), so the sequence
// answers "which" before the click rather than asking the user to press and find out.
// `aiming` is the modifier's state. The page shows it only where the pointer is: the
// aim's box, and the hand over an item a press takes (`aimOver`). A mark of it on
// `body` that the cursor rules read made Firefox visit every element of the page each
// time ⌥ went down or came up, about 55 ms each way on #4781's 1.5 million elements.
//
// Select mode (`s`) arms the page the same way for as long as it stands: its hints
// name targets for the keyboard, and the pointer takes any of them, or one between them,
// as ⌥-click would. A click in the picker otherwise went to the page under the hints, a
// link or a control, so the user's evident attempt to point became an activation.
//
// It comes off on blur as well as on keyup, because the sequence that switches windows takes
// the keyup with it, and a page left armed under nobody's hand is a claim the user
// cannot dismiss.
const aiming = createStateAtom(false);
// Draw mode and Capture area take every press on the page, for ink or for the area, so
// nothing aims while either stands, Design mode underneath Capture area included.
export const pointerModeStands = (get: AtomRead) =>
  pageModeStands(get, "draw") || pageModeStands(get, "capture-area");
/** Whether a press on the page marks it, with no key held. */
export const pressesMarkPage = (get: AtomRead) =>
  pointerModeStands(get) || designStands(get) || choosingTarget(get);
// Select mode selects inside Design mode too: its shared target map
// owns the pointer until a choice opens a comment in the current mode. Without that
// map, Design owns its own presses.
const aimIsAvailable = (get: AtomRead) =>
  !pointerModeStands(get) && (!designStands(get) || choosingTarget(get));
// Whether the page is armed, given whether the modifier is held: the one reading the
// box and the press claim both derive from, so the box cannot promise what the press
// does not do.
const armedBy = (held: boolean) =>
  aimIsAvailable(readAtom) && (held || choosingTarget(readAtom));
// The picker's promise under the pointer waits for a pointer that hovers: a finger's
// last tap, on the menu entry that opened the picker, is not where it stands.
const aimIsOn = () =>
  armedBy(aiming.peek()) && (aiming.peek() || !coarsePointer.matches);
// Modifier aim, declared once: the key listeners, the press guard (claimPress) and the
// reference's row all read this modifier. It is the page's one row that is not a key —
// a modifier held while the pointer clicks — so it binds nothing and the browser's
// click answers it, and no finger has a row for it. The label is spelled from the
// modifier through the keyboard's own table rather than written out twice in two
// platforms' glyphs. Its row stands with the aim's Layer (`layer`), when the gesture
// starts to work, and the modes it reads stand.
const AIM_MODIFIER = "Alt";
// Aim paint is synchronous: the keydown that arms the page and the press that follows
// may be one gesture, so a scheduled frame could leave the visible promise behind it.
// The hand where an armed press takes an item stands on the element under the pointer
// (chrome.css), as a mark's does (annotations/comment-marks.js), so a crossing restyles what that
// element holds rather than all `body` does; a control keeps its own cursor.
const paintItemHand = keepsOnOne(RUNTIME_PAINT_ATTRIBUTE.overItem);
// The crosshair of a mode that takes presses on the whole plane, Draw mode or Capture
// area, stands there too (integration.css), on the element inside a widget's tree
// where the pointer is over one, so a widget's control shows it, and never on Leaf's
// own surfaces, which keep their gestures and their cursors. Capture area claims the
// pointer's moves before the aim hears them, so it asks for this one itself.
const paintCrosshair = keepsOnOne(RUNTIME_PAINT_ATTRIBUTE.crosshair);
export function refreshCrosshair() {
  const at = pointerAt();
  const under =
    pointerModeStands(readAtom) && at.x >= 0
      ? elementFromPointAcross(at.x, at.y)
      : null;
  paintCrosshair(under && !leafSurface(under) ? under : null);
}
// The design name stands at the aim box's corner, from where the aim stands
// (annotations/design.js, `AimLabel`), so each placement of the aim places it again.
const nameOf = ({ anchor, element }: AimTarget) =>
  anchor.name ? `${anchor.name} · ${designName(element)}` : designName(element);
/** Have the aim read again what stands under the pointer. */
export const refreshAim = () => invalidate(aimMoved);
const aimMoved = invalidation();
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
// The aim over the page and what `margin` stands for on it, for as long as its Layer
// stands (`aimLayer`).
function aimOver(margin: MarginService) {
  // What the pointer is over, asked of the page rather than of an event, so pressing the key
  // without moving the mouse answers too — the user holds ⌥ to find out what they would
  // get, and the answer cannot wait for them to jiggle the mouse first. An open anchored comment box
  // is no reason to say nothing: the press still acts (it opens another target's own
  // draft), so the promise still paints — what stood down here left that one press made
  // blind.
  //
  // The margin layer is chrome that stands over the page, and a row there is about the
  // page element it stands by, so over a row the aim is at that element: the row is the
  // page's corner the user is pointing at, as it is in Design mode. A row drawn over its
  // element, as a pin on a picture is, covers one place in it, and the aim is at that
  // place: a finger can't see that the pin would take the whole picture.
  function onPage(node: Element | null) {
    if (!node || !inChrome(node)) return node;
    const target = margin.marginTargetAt(node);
    if (!target || inChrome(target)) return null;
    const { x, y } = pointerAt();
    const covered = pageElementAt(x, y, document);
    return covered && under(covered, target) ? covered : target;
  }
  function aimedTarget() {
    const pointer = pointerAt();
    if (pointer.x < 0) return null;
    const at = elementFromPointAcross(pointer.x, pointer.y);
    return pointedTarget(designStands() ? at : onPage(at));
  }
  function aimTarget() {
    if (pointerModeStands(readAtom)) return null;
    if (aimIsOn()) return aimedTarget();
    // Design mode's box and name follow a hovering pointer. A finger does not hover: its
    // last tap is not where it stands, and a box left there follows every scroll. The
    // hover reads the node a press there would (claimPress, `eventSource`), inside every
    // open shadow root, so a widget's row the press comments on is the one it names.
    const at = pointerAt();
    if (designStands() && at.x >= 0 && !coarsePointer.matches)
      return designTarget(
        innermostAt(document.elementFromPoint(at.x, at.y), at.x, at.y),
        margin,
      );
    return null;
  }
  // The target a press names, with the row inside it the press landed on: a comment on a
  // target taller than the window stands where the user pointed (readings/pointed-place.js).
  function pointedTarget(at: Element | null) {
    const target = at && (designStands() ? designTarget(at, margin) : aimTargetAt(at));
    // A drawing's part already names where on the picture it is.
    const point = target?.anchor.part ? null : pointInto(target?.element, at);
    return target && { ...target, point };
  }
  function refresh() {
    refreshCrosshair();
    const target = aimTarget();
    const aimed = target?.element ?? null;
    const at = pointerAt();
    const takes = aimed && !closestAcross(elementFromPointAcross(at.x, at.y), WORKS);
    paintItemHand(takes ? document.elementFromPoint(at.x, at.y) : null);
    const placed = paintAim(aimed, target?.surface);
    named.set(
      target && placed && designStands() ? { name: nameOf(target), placed } : null,
    );
  }
  function setAiming(on: boolean) {
    aiming.set(on);
    refresh();
  }
  // The modifier listener below can go unheard: a page reloaded under a held key — the poll following
  // a new revision — never hears it, and claimPress reads live modifier state, so every
  // press on the new page was claimed while nothing could paint the promise. Mouse events
  // carry that same live state, so the move re-derives the arm from the freshest carrier,
  // through the one setter, rather than trusting the latch.
  const pointerMove = (ev: PointerEvent) => {
    // The shared recorder was installed before this listener, so aimedTarget reads this
    // event's unrounded point when setAiming or refresh asks for it below.
    const held = ev.getModifierState(AIM_MODIFIER);
    if (held !== aiming.peek()) setAiming(held);
    else refresh();
  };
  // A mouse that leaves the window stands over nothing a press could take, so the hand and
  // the box come off while the page stays armed. The shared recorder hears the same
  // event first and forgets the position (base/pointer.js).
  const pointerOut = (ev: PointerEvent) => {
    if (ev.pointerType === "mouse" && !ev.relatedTarget) refresh();
  };
  return { onPage, aimedTarget, refresh, setAiming, pointerMove, pointerOut };
}

// ⌥-click means the item under the pointer, whatever it holds. It costs the page no
// chrome and the user no selection, and it reaches an item whose words are all
// inside a control. What it costs is discoverability, which the cursor answers as far as
// a modifier can: while the key is down the pointer says a click will aim.
//
// The press it aims with is the aim's alone, so it is taken at capture — ahead of every
// handler out on the page, and of the browser's own defaults. Read on the way back up
// instead, it was a press the page had already had: ⌥-clicking an option card opened the
// anchored comment box *and* picked the option, sending Claude a decision the user never made,
// and ⌥-clicking a tab's name aimed at the widget while switching the panel under it.
// Every widget that takes a press had it, because none of them was ever told. The box
// is the promise, and a press keeps it by being the only thing the press does.
//
// Claimed at the press rather than judged at the click, because the press is where ⌥
// states what the user meant. A key released before the button comes back up would
// otherwise leave a press already taken from the page doing nothing at all.
//
// What is armed is the page rather than the items on it: an armed press aims where there
// is an item under it, and acts on nothing where there isn't. The hand says which over
// an item; elsewhere the page keeps its own cursor, the I-beam over words no item holds
// and over content the user edits (chrome.css). Falling through to the page instead
// would leave the user reading the box to find out which of the two a press is about
// to be — and a suggestion's ✓ Accept stands in the margin layer over the page, so a
// press let through there sends Claude a decision. The aim takes it as a press on the
// change it stands by.
//
// A press is its down, its up and the click they make, a double press one event more, and
// the aim takes every one of them: which a widget listens on is not something the runtime
// can know, and lf-draft opens its editor on the click rather than on either mousedown,
// for reasons of its own. A press of another button ends in auxclick rather than click,
// and a link opens its new tab there, so the claim takes that too and acts on nothing.
const PRESS_EVENTS: readonly (
  | "pointerdown"
  | "mousedown"
  | "pointerup"
  | "mouseup"
  | "click"
  | "auxclick"
  | "dblclick"
)[] = [
  "pointerdown",
  "mousedown",
  "pointerup",
  "mouseup",
  "click",
  "auxclick",
  "dblclick",
];
// The press Design mode or the armed page has taken until the next one starts. An open
// picker owns the choice inside the current mode; otherwise Design owns its presses.
// A claimed press stays claimed when target resolution finds
// nothing: that gap cannot turn back into an activation underneath the mode, and the
// picker stays open for the next press.
//
// `previousPress` is the claim of the press before, kept for the rest of a multi-click:
// a claimed press extends to its continuation, which is the same gesture. The picker's
// first click chooses and closes it, and ⌥ can come up between the two presses, so the
// second press finds nothing armed and would reach the page as a link followed or a word
// selected. Chromium counts clicks on mousedown but not on pointerdown, so that is where
// the continuation is recognised.
// Each press's claim lives in the aim's Layer, for as long as it stands (`aimLayer`).
function pressClaims(
  margin: MarginService,
  { aimedTarget, onPage }: ReturnType<typeof aimOver>,
) {
  let claimedPress: ClaimedPress | null = null;
  let previousPress: ClaimedPress | null = null;
  const designPress = (ev: MouseEvent): ClaimedPress | null => {
    const pressed = eventSource(ev);
    return !choosingTarget(readAtom) && takesDesignPress(pressed, margin)
      ? { designMode: captured(designTarget(pressed, margin)) }
      : null;
  };
  function claimPress(ev: MouseEvent) {
    // Made and dropped at the same moment, which is the start of a press: a drag already
    // under way when the key goes down keeps the events it is waiting for, and one that
    // ends after the aim's own press can still be ended.
    if (ev.type === "pointerdown") {
      previousPress = claimedPress;
      // The node pressed, not the widget host a shadow tree retargets it to: a Leaf
      // surface a widget seats in its own shadow tree is only visible from inside.
      const pressed = eventSource(ev);
      const armed =
        armedBy(ev.getModifierState(AIM_MODIFIER)) &&
        (designStands()
          ? designTarget(pressed, margin)
          : onPage(ev.target instanceof Element ? ev.target : null));
      // The item the outline is naming, through the reading that named it (aimedTarget,
      // which aimTarget and so the box itself go through) rather than through this event's own
      // target. Both are hit tests at the one place the pointer is, and asking twice is what
      // let them differ: the browser resolves a press from its own dispatch, elementFromPoint
      // builds its own, and where two boxes share an edge — as cells do that
      // butt with no gap between them — nothing makes the two tie-break the same way.
      // A user ⌥-pressing on that seam was outlined one option and commented on the next.
      //
      // Under the picker the press chooses, which closes the picker, rather than comments.
      // Either way the press commits its target, so it captures it here, once for the
      // press and any continuation (readings/anchor-resolution.js, `captured`).
      claimedPress =
        designPress(ev) ??
        (armed
          ? { aim: captured(aimedTarget()), choosing: choosingTarget(readAtom) }
          : null);
    }
    if (!claimedPress && ev.type === "mousedown" && ev.detail > 1 && previousPress)
      claimedPress = { continuing: previousPress.continuing ?? previousPress };
    // Keyboard activation belongs to the control it is on, whatever the last pointer
    // did, and every captured press mode reads that the one way (base/pointer.js).
    if (pressIsKeyboardActivation(ev)) return;
    // WebKit gives a tap beside a link the link's click.
    if (!claimedPress && ev.type === "click") claimedPress = designPress(ev);
    if (!claimedPress) return;
    // Not on pointerdown, whose cancellation takes the mouse events with it — the click this
    // aim ends on included. On mousedown, which is where the selection, the focus and a
    // native drag would start, and on the click, since ⌥ on a link is a download.
    if (["mousedown", "click", "auxclick"].includes(ev.type)) ev.preventDefault();
    ev.stopPropagation();
    if (ev.type !== "click") return;
    if (claimedPress.continuing?.aim && claimedPress.continuing.choosing)
      // The continuation is a new pointer input to the focus handoff, though it
      // belongs to the choice already made. Renew that choice's field landing.
      commentOnTarget(claimedPress.continuing.aim);
    else if (claimedPress.aim && claimedPress.choosing) chooseTarget(claimedPress.aim);
    else if (claimedPress.aim) commentOnTarget(claimedPress.aim);
    else if (claimedPress.designMode) commentOnTarget(claimedPress.designMode);
  }
  return claimPress;
}
const modes = Atom.make((get) =>
  [pointerModeStands(get), designStands(get), choosingTarget(get)].join(),
);
/** The aim's modifier, pointer and presses, and its row of the keys, for as long as a live
 *  page's root stands. */
export const aimLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const margin = yield* Margin;
    const aim = aimOver(margin);
    // The aim is read again as a mode it follows comes or goes, and as the page moves
    // under the pointer.
    for (const moved of [modes, pageMoved, aimMoved])
      yield* registered(() => registry.subscribe<unknown>(moved, aim.refresh));
    yield* registered(() =>
      watchModifier(
        (ev) => (ev.key === AIM_MODIFIER ? ev.type === "keydown" : aiming.peek()),
        (on) => {
          if (on !== aiming.peek()) aim.setAiming(on);
        },
      ),
    );
    const signal = yield* Effect.abortSignal;
    document.addEventListener("pointermove", aim.pointerMove, { signal });
    document.addEventListener("pointerout", aim.pointerOut, { signal });
    const claimPress = pressClaims(margin, aim);
    for (const type of PRESS_EVENTS)
      document.addEventListener(type, claimPress, { capture: true, signal });
    yield* registered(() =>
      declareKeys(
        Atom.make((get) => [
          {
            scope: "page" as const,
            stands: "page" as const,
            title: null,
            rows: [
              {
                command: "aim.comment",
                title: "Comment under the pointer",
                keys: [],
                label: `${spell(AIM_MODIFIER)} click`,
                does: aimIsAvailable(get)
                  ? ("browser" as const)
                  : ("unavailable" as const),
              },
            ],
          },
        ]).pipe(Atom.withEquality(Equal.equals)),
        () => {},
      ),
    );
  }),
);
