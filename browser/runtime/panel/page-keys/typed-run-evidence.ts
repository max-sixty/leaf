/* Every shortcut runs, until a run of keys can't be shortcuts: a letter or a mark that is
   none, or a letter after a space. Then the run is a sentence, and what its keys did is
   taken back. No clock ends a run, so it goes back to the last key that types nothing, or
   the last press of the pointer. */
import { placeToReturnTo } from "./typed-run-take-back.js";
import type { Reader } from "./typed-run.js";

export const evidence = (): Reader => {
  let words = "";
  let ran: string[] = [];
  let goBack = placeToReturnTo();
  const end = () => {
    words = "";
    ran = [];
  };
  return {
    read: ({ char, binding, reading }) => {
      if (!words) {
        if (char === " ") return "act";
        goBack = placeToReturnTo();
      }
      const spaced = words.endsWith(" ") && char !== " ";
      words += char;
      const bound = reading.bindings.find((one) => one.binding === binding);
      if (char === " " || (bound && !spaced)) {
        if (bound) ran.push(bound.to.command);
        return "act";
      }
      const did = ran;
      const sentence = {
        words,
        ...(did.length > 0 && { before: () => goBack(did) }),
      };
      end();
      return sentence;
    },
    end,
  };
};
