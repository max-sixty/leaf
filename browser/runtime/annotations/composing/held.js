/* Compiled from held.ts by build/typescript.mjs; edit that file. */ /* What a finger last held, which the floating panel's field offers to comment on, as it
 * offers words the finger selected (page-selection.ts, `offeredWords`).
 *
 * It takes pictures alone, a chart or a drawing among them, whole or by the part under the
 * finger. Anywhere else, and on a drawing's words, a hold is the phone's, which selects
 * words or opens a link's menu. The next press on the page lets it go. Its box is the one a
 * held Alt draws under a mouse (aim.ts), whose way stands wherever a mouse is the main
 * pointer.
 *
 * The user chose this over opening the comment box straight from the hold, which needs its
 * own way to raise a phone's keyboard, and over a button in the panel that starts Select
 * mode, which also reaches whole paragraphs and options. */
import { Atom, Effect, Layer } from "/vendor/effect-ui.js";
import { coarsePointer, eventSource } from "../../base/pointer.js";
import {                createStateAtom } from "../../base/state-atom.js";
import { clearSelection } from "../../dom/native-selection.js";
import { claimReleaseClick } from "../../dom/press.js";
import { FINGER_SLOP } from "../../dom/scrolling.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import {
  aimTargetAt,

  captured,
} from "../../readings/anchor-resolution.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { box } from "./box.js";

const held = createStateAtom                  (null);
export const heldTarget = Atom.make((get) =>
  get(box.atom).on ? null : get(held.atom),
);
export const heldName = (get          ) => get(heldTarget)?.label ?? null;
/** Lets go of what the finger held, for the press that comments on it. */
export const takeHeld = () => {
  const target = held.peek();
  held.set(null);
  return target;
};

const HOLD_MS = 500;
// An icon in a control is how the control looks.
const PICTURES = "img, video, canvas, svg:not(:is(a[href], button) *)";
const DRAWN_WORDS = "svg :is(text, foreignObject)";
const onPicture = (event       ) => {
  const source = eventSource(event);
  return closestAcross(source, PICTURES) && !closestAcross(source, DRAWN_WORDS);
};

export const heldLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    let timer = 0;
    let from                                  = null;
    const listen =                                   (
      type   ,
      heard                                      ,
    ) => document.addEventListener(type, heard, { capture: true, signal });
    const lift = () => {
      clearTimeout(timer);
      from = null;
    };
    // A finger that moves on, however long it rested, was scrolling or sliding.
    const movedOn = () => {
      if (from) held.set(null);
      lift();
    };
    listen("pointerdown", (event) => {
      lift();
      if (leafSurface(eventSource(event))) return;
      held.set(null);
      if (!coarsePointer.matches || event.pointerType !== "touch" || !event.isPrimary)
        return;
      if (!onPicture(event)) return;
      from = { x: event.clientX, y: event.clientY };
      // Read before the page answers the finger, as a chart covers its bar with figures.
      const under = captured(aimTargetAt(elementFromPointAcross(from.x, from.y)));
      timer = window.setTimeout(() => {
        clearSelection(getSelection());
        // Safari sends one as the finger lifts, which would do what a tap on it does.
        claimReleaseClick();
        held.set(under);
      }, HOLD_MS);
    });
    listen("pointermove", ({ clientX, clientY }) => {
      if (from && Math.hypot(clientX - from.x, clientY - from.y) > FINGER_SLOP)
        movedOn();
    });
    listen("pointerup", lift);
    listen("pointercancel", movedOn);
    // The phone's menu for a picture, which chrome.css stops in Safari.
    listen("contextmenu", (event) => {
      if (from) event.preventDefault();
    });
  }),
);
