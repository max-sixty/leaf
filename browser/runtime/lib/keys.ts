/* Public keyboard and pointer predicates and vertical-list walk helpers for controls
   and widgets. Runtime-internal keyboard helpers live in `shared/keys.js`. */
import type { Html } from "/vendor/effect-ui.js";
import { walkStepRows } from "../shared/keys.js";
import { latinDigits } from "../shared/latin-key.js";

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

const DIGIT = /^\d$/u;
// The first number in a title, whole: with its sign, its fraction and the digits a mark or
// a space parts, as in −1, 1½, 1 ½, 1/2, 2.5, 7:30 and 1 000. A number in a name, as in lz4,
// v1.2 or GPT-4, is none; only scripts with capitals part words by spaces, so 每2小时 has its 2.
const NUMBER = /(?<![\p{LC}\p{N}][-.,:/⁄]?)[-−]?\p{N}+(?:[\s.,:/⁄]\p{N}+)*/u;

/** The digit that gives each of `answers`, in the order they are listed, or undefined for
 *  one that has none. An answer's number is the first in its title, whatever words stand
 *  around it, as in “3 nights” or “Every 2 hours”. An answer whose number is one digit
 *  has that digit, and beside it one with any other number has none, as 10 on a scale of
 *  0 to 10 or 1½ beside 1 and 2, so a digit never gives another amount than the one it
 *  names. Where no answer's number is one digit, as in 10, 25, 50, a number counts as
 *  words. One named in words has the digit among its `keys`, or else the next after the
 *  highest above it, or, where an answer below has that one or a lower, the next after the
 *  highest of all. A number reads the same in the digits of any script. */
export const answerDigits = (
  answers: readonly { readonly title: string; readonly keys?: readonly string[] }[],
): (string | undefined)[] => {
  const named = answers.map(({ title }) => NUMBER.exec(latinDigits(title))?.[0]);
  const numbers = named.some((number) => number && DIGIT.test(number)) ? named : [];
  const own = answers.map(
    ({ keys = [] }, at) =>
      numbers[at] ??
      keys.map(latinDigits).find((key) => DIGIT.test(key) && !numbers.includes(key)),
  );
  let highest = 0;
  const inPlace = own.map((named, at) => {
    const digit = named ?? String(highest + 1);
    if (!DIGIT.test(digit)) return undefined;
    const clashes =
      named === undefined
        ? own.slice(at).some((below) => below?.match(DIGIT) && below <= digit)
        : own.indexOf(named) < at;
    if (clashes) return undefined;
    highest = Math.max(highest, Number(digit));
    return digit;
  });
  return inPlace.map((digit, at) => {
    if (digit !== undefined || numbers[at] || highest >= 9) return digit;
    return String(++highest);
  });
};
