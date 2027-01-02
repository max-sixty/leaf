/* This module owns how a binding is drawn: which leading steps of a sequence match
 * presses the active interaction has accepted, and the keycaps every keyboard surface
 * draws of its steps, with `KeySequence`. */
import type { Html } from "/vendor/effect-ui.js";
import { spell, spokenBinding } from "./bindings.js";

/** One complete step, kept together through every presentation: the keys that take it,
 *  several where a row's bindings are alternatives, as `z` and `⌘z` both undo a stroke. */
export type KeySequenceStep = {
  keys: readonly string[];
  spoken: string;
  state: "neutral" | "pressed";
};
/** What a step's keys say on one line. */
export const stepText = ({ keys }: KeySequenceStep) => keys.join(" / ");
/** The step any one of `bindings` takes, drawn as its keycaps and said as its keys. */
export const bindingStep = (bindings: readonly string[]): KeySequenceStep => ({
  keys: bindings.map(spell),
  spoken: bindings.map(spokenBinding).join(" or "),
  state: "neutral",
});
/** One step for each of `bindings`, pressed one after another. */
export const neutralSteps = (bindings: readonly string[]) =>
  bindings.map((binding) => bindingStep([binding]));

// A pressed face means this exact step was accepted on the way to this route.
// Stop at the first divergence because a sequence is ordered.
export const progressSteps = (
  steps: readonly string[],
  pressed: readonly string[],
): KeySequenceStep[] => {
  let matching = true;
  return steps.map((text, i) => {
    matching = matching && pressed[i] === text;
    return {
      keys: [text],
      spoken: text,
      state: matching ? "pressed" : "neutral",
    };
  });
};

/** The words that name a sequence. */
export const sequenceLabel = (steps: readonly KeySequenceStep[]) =>
  steps.map(({ spoken }) => spoken).join(" then ");

// A sequence is one group named by its words, its keys hidden from a listener, who
// hears the name. A step's alternatives stand apart (`data-lf-key-or`), and a step the
// user has pressed takes their ink (`data-lf-sequence-step-state`; chrome.css). The
// caller chains what its surface adds onto the group, such as an id or a class.
export const KeySequence = <M>(h: Html.H<M>, steps: readonly KeySequenceStep[]) =>
  h.span
    .class("lf-binding-sequence")
    .attr("role", "group")
    .attr("aria-label", sequenceLabel(steps))
    .children(
      steps.flatMap((step) =>
        step.keys.map((key, index) =>
          h.kbd
            .class("lf-key-badge")
            .attr("data-lf-sequence-step-state", step.state)
            .attr("data-lf-key-or", index > 0 ? "" : undefined)
            .attr("aria-hidden", "true")
            .children(key),
        ),
      ),
    );
