/* Compiled from held.ts by build/typescript.mjs; edit that file. */ /* What a finger last held, which the floating panel's field offers to comment on, as it
 * offers words the finger selected (page-selection.ts, `offeredWords`).
 *
 * It takes pictures alone, a chart or a drawing among them, whole or by the part under the
 * finger. Anywhere else a hold is the phone's, which selects words or opens a link's menu.
 * The next press on the page lets it go. Its box is the one a held Alt draws under a mouse
 * (aim.ts).
 *
 * The user chose this over opening the comment box straight from the hold, which needs its
 * own way to raise a phone's keyboard, and over a button in the panel that starts Select
 * mode, which also reaches whole paragraphs and options. */
import { Atom, Effect, Layer } from "/vendor/effect-ui.js";
import { eventSource } from "../../base/pointer.js";
import {                createStateAtom } from "../../base/state-atom.js";
import { inlineText } from "../../lib/inline.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import {
  aimTargetAt,

  captured,
} from "../../readings/anchor-resolution.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { anchorLabelWith } from "../../records/thread/messages.js";
import { box } from "./box.js";

const held = createStateAtom                  (null);
export const heldTarget = Atom.make((get) =>
  get(box.atom).on ? null : get(held.atom),
);
/** The last part of its name, which says the most in a phone's one line. */
export const heldName = (get          ) => {
  const target = get(heldTarget);
  return target
    ? inlineText(anchorLabelWith(get, target.anchor)).split(" · ").at(-1)
    : null;
};
/** Lets go of what the finger held, for the press that comments on it. */
export const takeHeld = () => {
  const target = held.peek();
  held.set(null);
  return target;
};

const HOLD_MS = 500;
const SLOP = 10;
// As element-marks.css has them, where a finger can't select them. An icon in a control is
// how the control looks.
const PICTURES = "img, video, canvas, svg:not(:is(a[href], button) *)";
const onPicture = (event       ) =>
  closestAcross(eventSource(event), PICTURES) !== null;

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
      if (event.pointerType !== "touch" || !event.isPrimary || !onPicture(event))
        return;
      from = { x: event.clientX, y: event.clientY };
      // Read before the page answers the finger, as a chart covers its bar with figures.
      const under = captured(aimTargetAt(elementFromPointAcross(from.x, from.y)));
      timer = window.setTimeout(() => {
        getSelection()?.removeAllRanges();
        held.set(under);
      }, HOLD_MS);
    });
    listen("pointermove", ({ clientX, clientY }) => {
      if (from && Math.hypot(clientX - from.x, clientY - from.y) > SLOP) movedOn();
    });
    listen("pointerup", lift);
    listen("pointercancel", movedOn);
    // A held picture opens neither the phone's menu for it (element-marks.css stops
    // Safari's) nor, by the click Safari sends as the finger lifts, what a tap on it does.
    listen("contextmenu", (event) => {
      if (from && onPicture(event)) event.preventDefault();
    });
    listen("click", (event) => {
      if (!held.peek() || !onPicture(event)) return;
      event.preventDefault();
      event.stopPropagation();
    });
  }),
);
