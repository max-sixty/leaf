/* Surfaces fixed over the page and placed beside what they are about: the thread card by
   its margin cluster, the comment box by its target. A scroll carries each away with what
   it stands by while the user may still be in it, and none of the browser's own
   reveals can bring it back: a focus, a caret, or `scrollIntoView` scrolls the control's
   ancestors, and the surface is fixed over all of them. So each surface declares while
   it floats and how it is brought back, and the runtime brings it back where the browser
   would have revealed an ordinary control:

   - a landing in it (`bringBackSurfaceOf`), which `scrollThreadIntoView` makes for every
     thread and the comment box makes when `c` enters it;
   - an edit in it, as a browser brings a field back into view for the caret: the words
     typed, deleted, or pasted into a box it holds;
   - Tab reaching one of its controls, or focus moving from one of its controls to
     another, as sequential navigation reveals the control it reaches. Left unrevealed,
     the next key would let go of a control the user can't see (panel/page-keys/controller.js)
     and land them where Tab reaches it again. Focus otherwise arriving from outside is
     a landing, and a return (dom/focus.js, `onCurrentLocation`), such as a node the runtime
     replaced handing focus to its successor, is no move of the user's. Nor is a press:
     the pointer found the control where it stands, so a click into a card's reply
     leaves the page, and the box under the pointer, still. The first word typed
     there is an edit, which brings the card back if the window doesn't show the box;
   - a shrink of the room the window shows a page in (`revealOnShrink`) that covers a
     focused text box the window showed, as an on-screen keyboard does whether it resizes
     the layout viewport or stands over its foot. Under a finger, whose shrink is a
     keyboard's, the words the box is about (`subject`) come back with it. A shrink moves
     only the window's foot, so it covers no box the user had scrolled out of the window.
     Such a box stays where the user left it, as when a phone turns on its side or the
     window is made shorter.

   A surface that lays out more than it paints names the box the user sees of it
   (`box`), as the comment box lays out the frame of the card it grows into in
   transparent rows round the one field it paints; the box the user sees is the
   surface itself otherwise.

   Each asks what the browser asks of an ordinary control: whether the user sees all of
   it (dom/geometry.js, `seenRect`), clear of the room the floating panel takes. A surface
   whose size has changed since its placement stood it measures where the layout that
   resized it left it, which can reach past the window, as a card held by its foot does
   when a send adds a turn near the window's head. It
   answers with the landing of the placement that stands it (`standing`), and is
   judged then, unless it closed instead. A surface half under the panel is as unseen there as one scrolled off
   altogether. What a scroller inside the surface hides is the browser's to reveal, so
   the control is measured within the surface's own box.

   A surface hears no keys of its own. A key reaches it only as what the keyboard makes
   of it, so a page key such as `g` or `j` acts around a surface the user is still
   in, and one that lands in it or edits in it brings it back by doing so. What does not
   act there, a scroll or a turn arriving, leaves the surface where the page put it. */
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { coarsePointer } from "../base/pointer.js";
import type { AtomRead } from "../base/state-atom.js";
import { focused, onCurrentLocation } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import { seenRect } from "../dom/geometry.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { windowHeight } from "../lib/scroll-range.js";
import { isElement, under } from "../lib/shadow-tree.js";
import { alreadyShown, landTarget } from "./landing-scroll.js";

type OffFlowSurface = {
  surface: Element;
  floats: () => boolean;
  standing: () => Promise<boolean> | null;
  box: () => Element | null;
  subject: () => Range | Element | null;
  bringBack: () => unknown;
};
const surfaces = new Map<Element, OffFlowSurface>();

// A pixel's slack, so a card the boundary holds flush at the room's edge reads as shown.
const unseen = (node: Element, surface: Element) => {
  const box = node.getBoundingClientRect();
  const bounds = surface.getBoundingClientRect();
  const seen = seenRect(surface, new Map());
  return (
    !seen ||
    Math.max(box.top, bounds.top) < seen.top - 1 ||
    Math.min(box.bottom, bounds.bottom) > seen.bottom + 1
  );
};

function follow(
  { surface, floats, standing, subject, bringBack }: OffFlowSurface,
  node: Element,
  withSubject = false,
) {
  const judge = () => {
    if (!floats()) return;
    const about = withSubject ? subject() : null;
    // At the window's foot, where the box fits over the words in a phone on its side too.
    if (about && !alreadyShown(about))
      landTarget(about, { block: "end", sideways: false });
    else if (unseen(node, surface)) bringBack();
  };
  const landing = floats() ? standing() : null;
  if (landing) void landing.then((stood) => stood && judge());
  else judge();
}

export function declareOffFlowSurface(
  surface: Element,
  {
    floats = () => true,
    standing = () => null,
    box = () => surface,
    subject = () => null,
    bringBack,
  }: Omit<OffFlowSurface, "surface" | "floats" | "standing" | "box" | "subject"> & {
    floats?: () => boolean;
    standing?: () => Promise<boolean> | null;
    box?: () => Element | null;
    subject?: () => Range | Element | null;
  },
) {
  const reading = { surface, floats, standing, box, subject, bringBack };
  surfaces.set(surface, reading);
  const listening = new AbortController();
  surface.addEventListener(
    "lf-before-edit" satisfies keyof DocumentEventMap,
    (event) => {
      if (isElement(event.target)) follow(reading, event.target);
    },
    { capture: true, signal: listening.signal },
  );
  // A surface that goes, as a box drawn afresh on another surface does, is one no more.
  return () => {
    listening.abort();
    if (surfaces.get(surface) === reading) surfaces.delete(surface);
  };
}
// A Tab reaching a surface, or a move within it, a widget's shadow tree inside it
// included.
onCurrentLocation((node, cause, left) => {
  if (!node || cause === "return" || cause === "press") return;
  for (const reading of surfaces.values()) {
    const { surface } = reading;
    if (under(node, surface) && (cause === "step" || under(left, surface)))
      follow(reading, node);
  }
});

// The box the user sees of the surface floating over the page that holds `node`, or
// null where none does.
export const floatingBox = (node: Element) =>
  [...surfaces.values()]
    .find(({ surface, floats }) => floats() && under(node, surface))
    ?.box() ?? null;

// Whether `node` stands in a surface floating over the page.
export const offFlow = (node: Element) => floatingBox(node) !== null;

// Bring back the surface holding `node`, where the window does not show all of it; a
// node in flow needs nothing.
export function bringBackSurfaceOf(node: Element, withSubject = false) {
  for (const reading of surfaces.values())
    if (under(node, reading.surface)) follow(reading, node, withSubject);
}

/** Reveal the focused off-flow text box when the window's room shrinks over it, as an
 *  on-screen keyboard makes it do (lib/scroll-range.js, `windowHeight`), leaving it outside
 *  the window or covered by the floating panel. */
export const revealOnShrink = Layer.effectDiscard(
  Effect.gen(function* () {
    const atoms = yield* AtomRegistry.AtomRegistry;
    const signal = yield* Effect.abortSignal;
    const read: AtomRead = (atom) => atoms.get(atom);
    let lastHeight = windowHeight();
    let frame = 0;
    yield* Effect.addFinalizer(() => Effect.sync(() => cancelRender(frame)));
    for (const target of [window, window.visualViewport])
      target?.addEventListener(
        "resize",
        () => {
          const was = lastHeight;
          lastHeight = windowHeight();
          if (lastHeight >= was) return;
          const active = focused(read);
          if (!active || !typesText(active)) return;
          // A box beside its words stands where it stood before the shrink until a later
          // frame places it again, so a text box outside the window the shrink started
          // from is one the shrink didn't cover.
          const { top, bottom } = active.getBoundingClientRect();
          if (bottom <= 0 || top >= was) return;
          cancelRender(frame);
          frame = nextRender(() => {
            frame = 0;
            if (focused(read) === active && active.isConnected)
              bringBackSurfaceOf(active, coarsePointer.matches);
          });
        },
        { passive: true, signal },
      );
  }),
);
