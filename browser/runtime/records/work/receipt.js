/* Compiled from receipt.ts by build/typescript.mjs; edit that file. */ /* Whether the agent has the answer that stands on a widget declaring `awaits.receipt`,
 * which its seat paints on it (`data-lf-receipt`) and element-marks.css draws. */
import { Atom } from "/vendor/effect-ui.js";
import { runtimeAtoms } from "../../state/context.js";
import { readWork } from "./place.js";

export const receiptAtom = Atom.family((id        ) =>
  Atom.make((get)          => {
    const question = readWork(get).byId.get(`widget:${id}`);
    if (!question) return false;
    const sent = get(runtimeAtoms.workflows).filter(
      ({ subject }) => subject.kind === "widget" && subject.id === id,
    );
    // Leaf keeps no work for an answer the agent is done with.
    if (!sent.length) return !!question.answered;
    return sent.every(({ taken_in, reason }) => taken_in && reason !== "handed_back");
  }),
);
