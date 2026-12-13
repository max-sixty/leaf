/* This module owns how a binding is drawn: which leading steps of a sequence match
 * presses the active interaction has accepted, and the immutable key-sequence reading
 * every keyboard surface draws its keys from — with `KeySequence` in Effect UI views and
 * `paintKeySequence` / `keySequenceElement` in plain DOM. */
import { keeps, keepsText } from "../../lib/keeps.js";
import type { Html } from "/vendor/effect-ui.js";

// A step holds the keys that take it, several where a row's bindings are alternatives,
// as `z` and `⌘z` both undo a stroke, and its text joins them.
export const stepText = (keys: readonly string[]) => keys.join(" / ");

/** One complete step, kept together through every presentation. */
export type KeySequenceStep = {
  text: string;
  keys: readonly string[];
  spoken: string;
  state: "neutral" | "pressed";
};
export const neutralSteps = (steps: readonly string[]): KeySequenceStep[] =>
  steps.map((text) => ({
    text,
    keys: [text],
    spoken: text,
    state: "neutral",
  }));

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
      text,
      keys: [text],
      spoken: text,
      state: matching ? "pressed" : "neutral",
    };
  });
};

export function keySequenceModel(steps: readonly KeySequenceStep[]) {
  if (!steps.length) throw new Error("leaf: a key sequence needs a step");
  const reading = steps.map(({ text, keys, spoken, state }) =>
    Object.freeze({ text, keys: Object.freeze([...keys]), spoken, state }),
  );
  return Object.freeze({
    label: reading.map(({ spoken }) => spoken.replaceAll(" / ", " or ")).join(" then "),
    steps: Object.freeze(reading),
  });
}

export type KeySequenceModel = ReturnType<typeof keySequenceModel>;

// A sequence is one group named by its words, its keys hidden from a listener, who
// hears the name. A step's alternatives stand apart (`data-lf-key-or`), and a step the
// user has pressed takes their ink (`data-lf-sequence-step-state`; chrome.css). The
// caller chains what its surface adds onto the group, such as an id or a class.
export const KeySequence = <M>(h: Html.H<M>, model: KeySequenceModel) =>
  h.span
    .class("lf-binding-sequence")
    .attr("role", "group")
    .attr("aria-label", model.label)
    .children(
      model.steps.flatMap((step) =>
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

/** Paint `model` into a plain-DOM `span.lf-binding-sequence` in place, writing only
 *  changed attributes and keycap text (`keeps`/`keepsText`). */
export function paintKeySequence(
  group: HTMLElement,
  model: KeySequenceModel,
  extraClass?: string,
): HTMLElement {
  keeps(
    group,
    "class",
    extraClass ? `lf-binding-sequence ${extraClass}` : "lf-binding-sequence",
  );
  keeps(group, "role", "group");
  keeps(group, "aria-label", model.label);
  let index = 0;
  for (const step of model.steps) {
    for (let alt = 0; alt < step.keys.length; alt++) {
      let kbd = group.children[index];
      if (!kbd) {
        kbd = document.createElement("kbd");
        kbd.className = "lf-key-badge";
        kbd.setAttribute("aria-hidden", "true");
        group.append(kbd);
      }
      keeps(kbd, "data-lf-sequence-step-state", step.state);
      keeps(kbd, "data-lf-key-or", alt > 0 ? "" : null);
      keepsText(kbd, step.keys[alt]!);
      index += 1;
    }
  }
  while (group.children.length > index) group.lastElementChild?.remove();
  return group;
}

/** Create a plain-DOM `span.lf-binding-sequence` for `model`. */
export const keySequenceElement = (
  model: KeySequenceModel,
  extraClass?: string,
): HTMLElement => paintKeySequence(document.createElement("span"), model, extraClass);
