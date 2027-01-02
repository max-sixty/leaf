/* What a key pressed on any keyboard says to a binding. It imports nothing at run time, so
   the selector modules the build reads can ask it too. */
import type { Html } from "/vendor/effect-ui.js";

// A character of a script Latin keyboards don't type, as Arabic ؤ and ؟ and Japanese た are
// and é, £ and § aren't.
const OTHER_SCRIPT = /^[^\p{ASCII}\p{scx=Latin}\p{scx=Common}]/u;
const DIGIT = /^\p{Decimal_Number}$/u;
// What the keys beside the letters type on a US keyboard, alone and with Shift.
const US_SYMBOLS: Readonly<Record<string, string>> = {
  Backquote: "`~",
  Minus: "-_",
  Equal: "=+",
  BracketLeft: "[{",
  BracketRight: "]}",
  Backslash: "\\|",
  Semicolon: ";:",
  Quote: "'\"",
  Comma: ",<",
  Period: ".>",
  Slash: "/?",
};

/** What a press says to a binding, which is written in Latin letters and digits. A digit of
 *  any script is its number. A character of another script says what its key types on a US
 *  keyboard, so Russian с, on the key marked C, says c. Any other character says itself:
 *  on AZERTY and Dvorak the key that types c is c, wherever it stands. That includes
 *  punctuation some other-script layouts put on a letter's key, as Hebrew types / with Q,
 *  since AZERTY types ? with the key a US keyboard marks M, and a press doesn't tell which
 *  layout made it. `navigator.keyboard` wouldn't either: only Chromium has it, and it
 *  describes the user's first Latin layout rather than the one in use. */
export const latinKey = (
  { key, code }: Pick<Html.KeyPayload, "key" | "code">,
  shift = false,
) => {
  if (DIGIT.test(key)) {
    // Each script's ten digits stand in a row, from its zero.
    const at = key.codePointAt(0)!;
    let digit = 0;
    while (digit < 9 && DIGIT.test(String.fromCodePoint(at - digit - 1))) digit += 1;
    return String(digit);
  }
  if (!OTHER_SCRIPT.test(key)) return key;
  const [, letter] = /^Key([A-Z])$/.exec(code) ?? [];
  const [, number] = /^Digit(\d)$/.exec(code) ?? [];
  return letter?.toLowerCase() ?? number ?? US_SYMBOLS[code]?.[shift ? 1 : 0] ?? key;
};
