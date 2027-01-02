/* Every shortcut runs, as in `typed-run-evidence.ts`, and a run of keys is a sentence once
   it goes on past a key that is no shortcut. So one wrong key does nothing, as today, and
   a space may page down between two shortcuts. A pause ends a run, so what the user did
   before it stands. */
import { placeToReturnTo } from "./typed-run-take-back.js";
import type { Reader } from "./typed-run.js";

// Long enough that a slow typist's words hold together.
const PAUSE = 1500;
// "b" for "n", and then "n", is a slip between shortcuts.
const SHORTEST = 3;

export const recent = (): Reader => {
  let words = "";
  let ran: string[] = [];
  let typed = false;
  let last = 0;
  let goBack = placeToReturnTo();
  const end = () => {
    words = "";
    ran = [];
    typed = false;
  };
  return {
    read: ({ char, binding, at, reading }) => {
      if (at - last > PAUSE) end();
      last = at;
      if (!words) goBack = placeToReturnTo();
      words += char;
      if (typed && words.length >= SHORTEST) {
        const did = ran;
        const sentence = {
          words,
          ...(did.length > 0 && { before: () => goBack(did) }),
        };
        end();
        return sentence;
      }
      const bound = reading.bindings.find((one) => one.binding === binding);
      if (bound) ran.push(bound.to.command);
      else if (char !== " ") typed = true;
      return "act";
    },
    end,
  };
};
