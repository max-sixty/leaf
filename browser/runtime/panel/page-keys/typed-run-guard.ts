/* A letter soon after a different one runs nothing, and the fourth in a run is a
   sentence. Go-to's second key is exempt, since Go-to answers every key while it stands. */
import type { Reader } from "./typed-run.js";

const SOON = 300;

export const guard = (): Reader => {
  let words = "";
  let last = { char: "", at: 0 };
  return {
    read: ({ char, at, reading }) => {
      const soon = at - last.at < SOON;
      const same = char === last.char;
      words = soon ? words + char : char;
      last = { char, at };
      if (new Set(words).size > 1 && words.length > 3) {
        const sentence = { words };
        words = "";
        return sentence;
      }
      return soon && !same && reading.misses === null ? "nothing" : "act";
    },
    end: () => void (words = ""),
  };
};
