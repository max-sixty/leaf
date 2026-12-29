/* Compiled from held.ts by build/typescript.mjs; edit that file. */ /* What a finger last held, which the floating panel's field offers to comment on, as it
 * offers words the finger selected (page-selection.ts, `offeredWords`).
 *
 * Where the hold selects words, they are what it offers. So this takes only what has no
 * words under the finger, such as a picture or a chart's point. The next press on the page
 * lets it go. Its box is the one a held Alt draws under a mouse (aim.ts).
 *
 * The user chose this over opening the comment box straight from the hold, which needs its
 * own way to raise a phone's keyboard, and over a button in the panel that starts Select
 * mode, which also reaches whole paragraphs and options. */
import { Atom, Effect, Layer } from "/vendor/effect-ui.js";
import { eventSource } from "../../base/pointer.js";
import {                createStateAtom, readAtom } from "../../base/state-atom.js";
import { inlineText } from "../../lib/inline.js";
import { closestAcross } from "../../lib/shadow-tree.js";
import {
  aimTargetAt,

  captured,
} from "../../readings/anchor-resolution.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { anchorLabelWith } from "../../records/thread/messages.js";
import { box } from "./box.js";
import { pageSelection } from "./capture.js";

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
export const dropHeld = () => held.set(null);

// Later than a phone's own long press, which has usually selected any words by then.
const HOLD_MS = 600;
const SLOP = 10;
const onPicture = (event       ) =>
  closestAcross(eventSource(event), "img, video, canvas") !== null;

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
    // A finger that moves on, however long it rested, was scrolling or sliding, or has
    // selected the words under it.
    const movedOn = () => {
      if (from) dropHeld();
      lift();
    };
    listen("pointerdown", (event) => {
      lift();
      const source = eventSource(event);
      if (leafSurface(source)) return;
      dropHeld();
      // A held link opens the phone's own menu.
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      if (closestAcross(source, "a[href]")) return;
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
    listen("selectionchange", () => pageSelection() && movedOn());
    // A held picture opens neither the phone's menu for it (element-marks.css stops
    // Safari's) nor, by the click Safari sends as the finger lifts, what a tap on it does.
    listen("contextmenu", (event) => {
      if (from && onPicture(event)) event.preventDefault();
    });
    listen("click", (event) => {
      if (!readAtom(heldTarget) || !onPicture(event)) return;
      event.preventDefault();
      event.stopPropagation();
    });
  }),
);
