/* Compiled from lf-dial.ts by build/typescript.mjs; edit that file. */ import { defineWidget } from "/runtime/effect-widget.js";
import { readObligations } from "/runtime/widget-api.js";
import { Dial } from "./dial.js";

defineWidget("lf-dial", Dial, {
  members: { depth: { kept: true } },
  inputs: (element, { get }) => {
    const scope = element.parentElement ?? element;
    const { phase, unanswered } = readObligations(get, scope);
    return {
      obligations:
        phase === "ready" ? unanswered.map((item) => item.id).join("\0") : phase,
    };
  },
});
