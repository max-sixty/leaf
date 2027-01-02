/* What a finger last held, which the floating panel's field offers to comment on, as it
 * offers words the finger selected (page-selection.ts, `offeredWords`).
 *
 * It takes pictures alone, a chart or a drawing among them, whole or by the part under the
 * finger, whatever elements a widget draws its parts as. Anywhere else, and on a picture's
 * words, a hold is the phone's, which selects words or opens a link's menu. The next press
 * on the page lets it go. Its box is the one a held Alt draws under a mouse (aim.ts), whose
 * way stands wherever a mouse is the main pointer. The field's end offers Draw, for one
 * spot in the picture (panel/field.ts, `targetPress`).
 *
 * The user chose this over opening the comment box straight from the hold, which needs its
 * own way to raise a phone's keyboard, and over a button in the panel that starts Select
 * mode, which also reaches whole paragraphs and options. */
import { Atom, AtomRegistry, Effect, Layer } from "/vendor/effect-ui.js";
import { coarsePointer, eventSource } from "../../base/pointer.js";
import { createStateAtom } from "../../base/state-atom.js";
import { clearSelection } from "../../dom/native-selection.js";
import { overWords } from "../../dom/widget-elements.js";
import { claimReleaseClick } from "../../dom/press.js";
import { FINGER_SLOP } from "../../dom/scrolling.js";
import { closestAcross } from "../../shared/shadow-tree.js";
import {
  aimTargetAt,
  type AimTarget,
  captured,
  pressedAt,
  visualAt,
} from "../../readings/anchor-resolution.js";
import { elementFromPointAcross, leafSurface } from "../../readings/passages.js";
import { box } from "./box.js";

const held = createStateAtom<AimTarget | null>(null);
export const longPressTarget = Atom.make((get) =>
  get(box.atom).on ? null : get(held.atom),
);
export const clearLongPressTarget = () => held.set(null);

const HOLD_MS = 500;
// An icon in a control is how the control looks. A photo in a link is still a picture.
const PICTURES = "img, video, canvas, svg:not(:is(a[href], button) *)";
const DRAWN_WORDS = "svg :is(text, foreignObject)";
const onPicture = (event: PointerEvent) => {
  const source = eventSource(event);
  if (closestAcross(source, PICTURES)) return !closestAcross(source, DRAWN_WORDS);
  const part = visualAt(source)?.part;
  if (!part) return false;
  const words = document.createRange();
  words.selectNodeContents(part.element);
  return !overWords(words, event.clientX, event.clientY);
};

export const heldLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    const registry = yield* AtomRegistry.AtomRegistry;
    let timer = 0;
    let from: { x: number; y: number } | null = null;
    const listen = <K extends keyof DocumentEventMap>(
      type: K,
      heard: (event: DocumentEventMap[K]) => void,
    ) => document.addEventListener(type, heard, { capture: true, signal });
    const lift = () => {
      clearTimeout(timer);
      from = null;
    };
    // A finger that moves on, however long it rested, was scrolling or sliding.
    const movedOn = () => {
      if (from) clearLongPressTarget();
      lift();
    };
    listen("pointerdown", (event) => {
      lift();
      if (leafSurface(eventSource(event))) return;
      clearLongPressTarget();
      if (!coarsePointer.matches || event.pointerType !== "touch" || !event.isPrimary)
        return;
      if (!onPicture(event)) return;
      from = { x: event.clientX, y: event.clientY };
      // Read before the page answers the finger, as a chart covers its bar with figures.
      const hit = elementFromPointAcross(from.x, from.y);
      const target = captured(aimTargetAt(hit));
      const under = target && pressedAt((atom) => registry.get(atom), target, hit);
      timer = window.setTimeout(() => {
        if (registry.get(box.atom).on) return;
        clearSelection(getSelection());
        // Safari sends a click as the finger lifts, which would do what a tap does.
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
