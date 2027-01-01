/* Internal keyboard helpers for runtime owners. Public key utilities live in
   `lib/keys.js`. */

import { type Html, ListNavigation } from "/vendor/effect-ui.js";
import { capitalized } from "./text-format.js";

// Whether a key is pressed with no modifier, for itself rather than an input method.
export const plainKey = ({ shift, ctrl, alt, meta, composing }: Html.KeyPayload) =>
  !shift && !ctrl && !alt && !meta && !composing;

const WALK_STEPS = [
  ["ArrowUp", "previous"],
  ["ArrowDown", "next"],
  ["Home", "first"],
  ["End", "last"],
] as const;

// The four vertical-walk entries (`ArrowUp`, `ArrowDown`, `Home`, `End`) for a list:
// each step's dotted id (`${id}.next`), key, title (`Next ${noun}`), and whether a held
// key repeats. Callers map these to their own row shape (`RenderedKeys` or `KeyRow`).
export const walkStepRows = (id: string, noun: string) =>
  WALK_STEPS.map(([key, step]) => ({
    id: `${id}.${step}`,
    keys: [key],
    title: `${capitalized(step)} ${noun.toLowerCase()}`,
    repeat: key.startsWith("Arrow"),
  }));

// The arrows that step back (`previous`) and ahead (`next`) along a row of controls
// (`ListNavigation.arrowKeys`). Back is the side the row's words run from: left in
// left-to-right text and right in right-to-left text, where the first item stands at the
// right, as the ARIA tabs, toolbar and slider patterns ask. Read from the directionality
// of the node the row lays out in (`:dir()`), which the `dir` attributes around it
// decide, as the theme's direction rules read it; a `direction` set in CSS alone moves
// neither. Reading the computed `direction` instead would recalculate style for whatever
// other work has written to the document before it.
export const rowArrows = (node: Element) =>
  ListNavigation.arrowKeys("horizontal", node.matches(":dir(rtl)"));

// Observe whether a modifier state holds without claiming keys: reads keydown and keyup
// passively in capture (before a focused field stops keys at its host) and clears when
// the window loses focus or the tab hides, both of which steal keyup.
export function watchModifier(
  held: (event: KeyboardEvent) => boolean,
  onChange: (on: boolean) => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const read = (event: KeyboardEvent) => onChange(held(event));
  addEventListener("keydown", read, { capture: true, signal });
  addEventListener("keyup", read, { capture: true, signal });
  addEventListener("blur", () => onChange(false), { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) onChange(false);
    },
    { signal },
  );
  return () => controller.abort();
}
