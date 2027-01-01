/* Public keyboard and pointer predicates and vertical-list walk helpers for controls
   and widgets. Runtime-internal keyboard helpers live in `shared/keys.js`. */
import type { Html } from "/vendor/effect-ui.js";
import { capitalized } from "./text-format.js";

// Which platform's primary modifier applies (`⌘` on Apple platforms, `Ctrl` elsewhere).
export const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// Whether a key belongs to the input method the user composes words with, as the Enter
// that confirms a Japanese word does. Safari ends the composition before it sends that
// Enter, which then says so by `keyCode` alone (WebKit bug 165004).
export const composingKey = (event: KeyboardEvent) =>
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
export const plainPress = (event: MouseEvent) =>
  event.button === 0 &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey;

// The same plain primary press on an Effect UI pointer/click handler payload.
export const plainClick = ({ button, alt, ctrl, meta, shift }: Html.PointerPayload) =>
  button === 0 && !alt && !ctrl && !meta && !shift;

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

// Vertical-walk `RenderedKeys` rows for a widget list: `id` names the dotted command ids
// (`${id}.next`), `noun` completes each title (`Next ${noun}`), and `message` builds
// the view's message for each binding.
export const rowWalkKeys = <Msg>(
  id: string,
  noun: string,
  message: (binding: string) => Msg,
) =>
  walkStepRows(id, noun).map((row) => ({
    ...row,
    travels: true as const,
    message: message(row.keys[0]!),
  }));
