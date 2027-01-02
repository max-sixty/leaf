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
     typed, deleted, or pasted into a box it holds. Where the user sees the caret nothing
     moves, whatever covers the rest of the box, and where they see part of the box the
     page scrolls only as far as the box is cut;
   - Tab reaching one of its controls, or focus moving from one of its controls to
     another, as sequential navigation reveals the control it reaches. Left unrevealed,
     the next key would let go of a control the user can't see (panel/page-keys/controller.js)
     and land them where Tab reaches it again. Focus otherwise arriving from outside is
     a landing, and a return (dom/focus.js, `onLocationChange`), such as a node the runtime
     replaced handing focus to its successor, is no move of the user's. Nor is a press:
     the pointer found the control where it stands, so a click into a card's reply
     leaves the page, and the box under the pointer, still. The first word typed
     there is an edit, which brings the card back if the window doesn't show the box;
   - a shrink of the room the window shows a page in (`revealOnShrink`) that covers a
     focused text box the window showed, as an on-screen keyboard does whether it resizes
     the layout viewport or stands over its foot. Under a finger, whose shrink is a
     keyboard's, the words the box is about (`subject`) come back with it and the rest of
     their row or paragraph, an element's head clear of a box that stands over it
     (`room`). A shrink moves
     only the window's foot, so it covers no box the user had scrolled out of the window,
     and such a box stays where the user left it. Safari can scroll the page to the box
     and away again as its keyboard rises, so the box comes back after each of its scrolls
     until the user's next input. A phone turned while its user types
     wraps the whole page again, which can leave the box screens away whichever way the
     window's height went, so a turn brings it back from wherever it stands.

   A version that lands holds what a surface is about (`subject`) where the user sees it
   while they are on the surface (reading-place.js, `capturePlace`), and so the surface too.
   Where that marked no place, the version brings back the box they are typing in
   (features/version-continuity.js).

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
   the control is measured within the surface's own box. One that stands past that box, as
   the comment box's other responses do, is measured by itself.

   A surface hears no keys of its own. A key reaches it only as what the keyboard makes
   of it, so a page key such as `g` or `j` acts around a surface the user is still
   in, and one that lands in it or edits in it brings it back by doing so. What does not
   act there, a scroll or a turn arriving, leaves the surface where the page put it. */
import { AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { coarsePointer } from "../base/pointer.js";
import type { AtomRead } from "../base/state-atom.js";
import { watchScrolls } from "../dom/arrivals.js";
import { focused, onLocationChange } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import { layoutWindow, seenRect, shownWindow } from "../dom/geometry.js";
import { userCaret } from "../dom/native-selection.js";
import { onUserInput } from "../dom/user-inputs.js";
import { cancelRender, nextRender } from "../lib/frame-pass.js";
import { windowHeight } from "../shared/scroll-range.js";
import { isWithin } from "../lib/composed-tree.js";
import { nativeLayerHolding } from "../shared/shadow-tree.js";
import { moveScrollerBy } from "../dom/scrolling.js";
import { alreadyShown, landTarget } from "./landing-scroll.js";
import { pointInto } from "./anchor-line.js";
import { carriersOf } from "./scroll-containers.js";
import type { Box } from "../base/box.js";

type OffFlowSurface = {
  surface: Element;
  floats: () => boolean;
  standing: () => Promise<boolean> | null;
  box: () => Element | null;
  subject: () => Range | Element | null;
  room: () => number;
  bringBack: () => unknown;
};
const surfaces = new Map<Element, OffFlowSurface>();

// How far down a scroll would have to go to show all of `box`, a part of `surface` or what
// `surface` names in the page's flow: 0
// where the user sees it all, and null where they see none of it. A pixel's slack, so a
// card the boundary holds flush at the room's edge reads as shown.
const cutFrom = (box: Box, surface: Element) => {
  const bounds = surface.getBoundingClientRect();
  const top = Math.max(box.top, bounds.top);
  const bottom = Math.min(box.bottom, bounds.bottom);
  const { left, right } = box;
  const seen =
    bottom > top && seenRect(surface, new Map(), { left, right, top, bottom });
  if (!seen) return null;
  if (bottom > seen.bottom + 1) return bottom - seen.bottom;
  return top < seen.top - 1 ? top - seen.top : 0;
};

function follow(
  { surface, floats, standing, subject, room, bringBack }: OffFlowSurface,
  node: Element,
  { withSubject = false, caret }: { withSubject?: boolean; caret?: () => Box } = {},
) {
  const judge = () => {
    if (!floats()) return;
    const about = withSubject ? subject() : null;
    const clear = () =>
      about instanceof Element
        ? about.getBoundingClientRect().top - shownWindow({ item: about }).top
        : Infinity;
    // A question too long to show whole stands best with its head just clear of the box over
    // it. Landing it again would put the head back under, and the scroll that made would
    // have this judged again on every frame. The box follows a scroll a frame late, so it
    // is left to come to its place.
    if (room() > 0 && Math.abs(clear() - room()) < 1) return;
    let lands = about && !alreadyShown(about);
    if (lands) landTarget(about, { block: "nearest", sideways: false });
    if (about instanceof Element)
      for (const carrier of carriersOf(about)) {
        if (Math.abs(clear()) > room() - 1) break;
        moveScrollerBy(carrier, clear() - room());
        lands = true;
      }
    // The rest of the row or paragraph the words stand in comes in with them, as far as
    // the box over them leaves room. Words already in view move only where all of it fits.
    const around =
      about instanceof Range && pointInto(document.body, about.startContainer);
    if (around) {
      const shown = shownWindow({ item: around });
      const spare = about.getBoundingClientRect().top - shown.top - room();
      const below = around.getBoundingClientRect().bottom - shown.bottom;
      const by = Math.min(spare, below);
      const [carrier] = carriersOf(around);
      if (carrier && by >= 1 && (lands || by === below)) {
        moveScrollerBy(carrier, by);
        lands = true;
      }
    }
    if (lands) return;
    if (caret && cutFrom(caret(), surface) === 0) return;
    // By itself where a popover holds it, whose own box can have no height, or where it
    // is drawn beyond the surface's box, as the comment box's options are.
    const opened = nativeLayerHolding(node);
    const box = node.getBoundingClientRect();
    const bounds = surface.getBoundingClientRect();
    const beyond = box.bottom <= bounds.top || box.top >= bounds.bottom;
    const within =
      beyond || (opened && opened !== surface && isWithin(opened, surface))
        ? node
        : surface;
    const cut = cutFrom(box, within);
    if (cut === 0) return;
    const [carrier] = carriersOf(surface);
    if (caret && carrier && cut !== null) moveScrollerBy(carrier, cut);
    else bringBack();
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
    room = () => 0,
    bringBack,
  }: Pick<OffFlowSurface, "bringBack"> & {
    floats?: () => boolean;
    standing?: () => Promise<boolean> | null;
    box?: () => Element | null;
    subject?: () => Range | Element | null;
    room?: () => number;
  },
) {
  const reading = { surface, floats, standing, box, subject, room, bringBack };
  surfaces.set(surface, reading);
  const listening = new AbortController();
  surface.addEventListener(
    "lf-before-edit" satisfies keyof DocumentEventMap,
    (event) => {
      const field = event.target as HTMLElementTagNameMap["leaf-text"];
      follow(reading, field, { caret: () => field.caretBox });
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
onLocationChange((node, cause, left) => {
  if (!node || cause === "return" || cause === "press") return;
  for (const reading of surfaces.values()) {
    const { surface } = reading;
    if (isWithin(node, surface) && (cause === "step" || isWithin(left, surface)))
      follow(reading, node);
  }
});

const floatingHolder = (node: Element) =>
  [...surfaces.values()].find(
    ({ surface, floats }) => floats() && isWithin(node, surface),
  );

// The box the user sees of the surface floating over the page that holds `node`, or
// null where none does.
export const floatingBox = (node: Element) => floatingHolder(node)?.box() ?? null;

// What in the page that surface is about, or null where it is about nothing drawn there.
export const subjectOf = (node: Element) => floatingHolder(node)?.subject() ?? null;

// What in the page the surfaces standing over it are about, as an open thread's card is
// about its words, whether or not the user is on the card.
export const openSubjects = () =>
  [...surfaces.values()].flatMap(({ floats, subject }) => {
    const about = floats() ? subject() : null;
    return about ? [about] : [];
  });

// The placement about to stand the surface floating over the page that holds `node`, or
// null where it stands.
export const floatingLanding = (node: Element) =>
  floatingHolder(node)?.standing() ?? null;

// Whether `node` stands in a surface floating over the page.
export const offFlow = (node: Element) => floatingBox(node) !== null;

// Bring back the surface holding `node`, where the window does not show all of it; a
// node in flow needs nothing.
export function bringBackSurfaceOf(node: Element, withSubject = false) {
  for (const reading of surfaces.values())
    if (isWithin(node, reading.surface)) follow(reading, node, { withSubject });
}

// The caret in `box`, a text box in the page's flow, or null where the browser keeps it
// to itself, as in a native field.
function caretIn(box: Element) {
  if (box.matches("leaf-text"))
    return (box as HTMLElementTagNameMap["leaf-text"]).caret;
  const caret = userCaret();
  return caret && isWithin(caret.node, box) ? (caret.letter ?? caret.element) : null;
}

// `box` where the window can show all of it, or null.
const whole = (box: Element) =>
  box.getBoundingClientRect().height <= shownWindow({ item: box }).height ? box : null;

/** Reveal the focused off-flow text box when the window's room shrinks over it, as an
 *  on-screen keyboard makes it do (shared/scroll-range.js, `windowHeight`), leaving it outside
 *  the window or covered by the floating panel, or when a phone is turned. A box in the
 *  page's flow can reach past the keyboard, as a file or a draft does, so there it is the
 *  caret that is revealed. Where the browser keeps the caret to itself it is the box, since
 *  the browser reveals the one a tap focused but not one a script did, and a box too tall
 *  to show whole stays where it is, since the caret could be at either end. */
export const revealOnShrink = Layer.effectDiscard(
  Effect.gen(function* () {
    const atoms = yield* AtomRegistry.AtomRegistry;
    const signal = yield* Effect.abortSignal;
    const read: AtomRead = (atom) => atoms.get(atom);
    let lastHeight = windowHeight();
    let lastWidth = layoutWindow().right;
    let frame = 0;
    // The box being typed in as the phone was turned or its keyboard rose, until the
    // user's next input. The browser scrolls the page more than once meanwhile, and as the
    // phone turns an editor scrolls it again by what its lines gained or lost at the new
    // width, so each scroll is answered.
    let settling: Element | null = null;
    yield* Effect.addFinalizer(() => Effect.sync(() => cancelRender(frame)));
    const reveal = (box: Element) => {
      cancelRender(frame);
      frame = nextRender(() => {
        frame = 0;
        if (focused(read) !== box || !box.isConnected) return;
        if (offFlow(box)) return bringBackSurfaceOf(box, coarsePointer.matches);
        landTarget(caretIn(box) ?? whole(box), { block: "nearest", sideways: false });
      });
    };
    const stopInputs = onUserInput(() => (settling = null));
    const stopScrolls = watchScrolls(() => settling && reveal(settling));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stopInputs();
        stopScrolls();
      }),
    );
    for (const target of [window, window.visualViewport])
      target?.addEventListener(
        "resize",
        () => {
          const height = lastHeight;
          const width = lastWidth;
          lastHeight = windowHeight();
          lastWidth = layoutWindow().right;
          const active = focused(read);
          if (!active || !typesText(active)) return;
          if (coarsePointer.matches && lastWidth !== width) settling = active;
          if (settling === active) return reveal(active);
          // Safari's height for a page under its keyboard wavers by a fraction of a
          // pixel as the page scrolls.
          if (lastHeight > height - 1) return;
          // A box beside its words stands where it stood before the shrink until a later
          // frame places it again, so a text box, or a caret, outside the window the
          // shrink started from is one the shrink didn't cover.
          const stood = (!offFlow(active) && caretIn(active)) || active;
          const { top, bottom } = stood.getBoundingClientRect();
          if (bottom <= 0 || top >= height) return;
          if (coarsePointer.matches) settling = active;
          reveal(active);
        },
        { passive: true, signal },
      );
  }),
);
