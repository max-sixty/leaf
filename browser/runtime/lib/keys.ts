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
const isNumber = (title: string) => title !== "" && !Number.isNaN(Number(title));

// A title that begins with an amount, as in “½ tablet”, “1.0 mg”, “$5” or “2小时”.
// Only a script with capitals parts words by spaces, so there alone letters that follow at
// once make the digits part of a name.
const AMOUNT =
  /^((?:[-−]|\p{Sc}\s?)*)(\d+(?:[.,\s]\d{3})*(?:[.,]\d+)?(?:\s?\p{No}|(?:\s\d+)?[/⁄]\d+)?|\p{No})(?![\p{LC}\p{N}]|[\s.,:/⁄]\p{N}|[-‐‑]|\s?[–—~]\s?\p{N}|\s(?:-|to|or)\s\p{N}|\s[ap]\.?m\b)/iu;
// The digit that names the amount `title` begins with, as 1 does “1.0 mg”, or "" where
// none does, or undefined where the title begins with no amount.
const amountDigit = (title: string) => {
  const [, sign, number] = AMOUNT.exec(title) ?? [];
  if (number === undefined) return undefined;
  const whole = number.replace(/[.,]0{1,2}$/u, "");
  return DIGIT.test(whole) && !/[-−]/u.test(sign!) ? whole : "";
};

/** The digit that gives each of `answers`, in the order they are listed, or undefined for
 *  one that has none.
 *
 *  Where every answer but those the widget adds (`aside`) begins with an amount, a digit
 *  gives that whole amount or nothing: of ½, 1, 1½ and 2 tablets, 1 and 2 give 1 and 2,
 *  and no digit gives 10, 25 or 50. A range is no amount, nor is a clock time or a digit
 *  that runs into letters, as in 2FA.
 *
 *  Elsewhere an answer named by one digit has it, and beside it one named by a longer
 *  number has none. Where no answer is named by a digit, a number counts as words. One
 *  named in words has the digit among its `keys`, or else the next after the highest above
 *  it, or, where an answer below has that one or a lower, the next after the highest of
 *  all. A number reads the same in the digits of any script. */
export const answerDigits = (
  answers: readonly {
    readonly title: string;
    readonly keys?: readonly string[];
    readonly aside?: boolean | undefined;
  }[],
): (string | undefined)[] => {
  const titles = answers.map(({ title }) => latinDigits(title.trim()));
  const amounts = titles.map((title, at) =>
    answers[at]!.aside ? "" : amountDigit(title),
  );
  if (answers.some(({ aside }) => !aside) && !amounts.includes(undefined))
    return amounts.map((digit, at) =>
      digit && amounts.indexOf(digit) === at ? digit : undefined,
    );
  const digitNamed = titles.some((title) => DIGIT.test(title));
  const numbers = titles.map((title) => digitNamed && isNumber(title));
  const own = answers.map(({ keys = [] }, at) =>
    numbers[at]
      ? titles[at]!
      : keys.map(latinDigits).find((key) => DIGIT.test(key) && !titles.includes(key)),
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
