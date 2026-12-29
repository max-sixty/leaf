/* Compiled from keys.ts by build/typescript.mjs; edit that file. */ /* The keys a control answers, read from the control: whether a key is the input method's
   instead, what activates a button, the press a control claims for itself, platform
   modifier detection, passive modifier observation, the arrows that step back and ahead
   along a row of controls in its text direction, and the arrow-walk rows for a vertical
   list. */
import {            ListNavigation } from "/vendor/effect-ui.js";
import { capitalized } from "./words.js";

// Which platform's primary modifier applies (`⌘` on Apple platforms, `Ctrl` elsewhere).
export const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// Whether a key belongs to the input method the user composes words with, as the Enter
// that confirms a Japanese word does. Safari ends the composition before it sends that
// Enter, which then says so by `keyCode` alone (WebKit bug 165004).
export const composingKey = (event               ) =>
  event.isComposing || event.keyCode === 229;

// What activates a focused button, stated once because it is the platform's fact and not
// any one row's. A link is the case that keeps this honest: Enter follows an <a> and
// Space scrolls the page, so a row over links names Enter alone. The shared fact is what
// a button answers, not what every control does.
export const PRESS = ["Enter", " "];

// Whether a press is the plain one a control or link claims for itself: the primary
// button with no modifier held. Every modifier asks the platform for something else —
// Cmd- or Ctrl-click opens a link elsewhere and Ctrl-click is the Mac's context menu,
// Shift extends a selection or opens a window, Alt downloads or aims at the item — so a
// handler that takes over a press leaves a modified one to the browser.
export const plainPress = (event            ) =>
  event.button === 0 &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey;

// Whether a key is pressed with no modifier, for itself rather than an input method.
export const plainKey = ({ shift, ctrl, alt, meta, composing }                 ) =>
  !shift && !ctrl && !alt && !meta && !composing;

// The same plain primary press on an Effect UI pointer/click handler payload.
export const plainClick = ({ button, alt, ctrl, meta, shift }                     ) =>
  button === 0 && !alt && !ctrl && !meta && !shift;

// The arrows that step back (`previous`) and ahead (`next`) along a row of controls
// (`ListNavigation.arrowKeys`). Back is the side the row's words run from: left in
// left-to-right text and right in right-to-left text, where the first item stands at the
// right, as the ARIA tabs, toolbar and slider patterns ask. Read from the directionality
// of the node the row lays out in (`:dir()`), which the `dir` attributes around it
// decide, as the theme's direction rules read it; a `direction` set in CSS alone moves
// neither. Reading the computed `direction` instead would recalculate style for whatever
// other work has written to the document before it.
export const rowArrows = (node         ) =>
  ListNavigation.arrowKeys("horizontal", node.matches(":dir(rtl)"));

const WALK_STEPS = [
  ["ArrowUp", "previous"],
  ["ArrowDown", "next"],
  ["Home", "first"],
  ["End", "last"],
]         ;

// The four vertical-walk entries (`ArrowUp`, `ArrowDown`, `Home`, `End`) for a list:
// each step's dotted id (`${id}.next`), key, title (`Next ${noun}`), and whether a held
// key repeats. Callers map these to their own row shape (`DrawnKeys` or `KeyRow`).
export const walkStepRows = (id        , noun        ) =>
  WALK_STEPS.map(([key, step]) => ({
    id: `${id}.${step}`,
    keys: [key],
    title: `${capitalized(step)} ${noun.toLowerCase()}`,
    repeat: key.startsWith("Arrow"),
  }));

// Vertical-walk `DrawnKeys` rows for a widget list: `id` names the dotted command ids
// (`${id}.next`), `noun` completes each title (`Next ${noun}`), and `message` builds
// the view's message for each binding.
export const rowWalkKeys =      (
  id        ,
  noun        ,
  message                          ,
) =>
  walkStepRows(id, noun).map((row) => ({
    ...row,
    travels: true         ,
    message: message(row.keys[0] ),
  }));

// Observe whether a modifier state holds without claiming keys: reads keydown and keyup
// passively in capture (before a focused field stops keys at its host) and clears when
// the window loses focus or the tab hides, both of which steal keyup.
export function watchModifier(
  held                                   ,
  onChange                       ,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const read = (event               ) => onChange(held(event));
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
