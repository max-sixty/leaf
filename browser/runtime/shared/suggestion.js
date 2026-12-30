/* Compiled from suggestion.ts by build/typescript.mjs; edit that file. */ /* What deciding an `lf-suggestion` does, one rule for the server's reading of the log and
   the browser's: the user's decision stands at the suggestion's `decide`, and its outcome
   takes one of the two slots off the page. */

export const SUGGESTION = "lf-suggestion";

const RETIRES                                   = {
  accept: "lf-old",
  reject: "lf-new",
};

/** The slots a suggestion holds. */
export const SLOTS                    = Object.values(RETIRES);

/** The slot tag that `outcome` takes off the page, or undefined where it is no outcome. */
export const retiredSlot = (outcome         )                     =>
  typeof outcome === "string" && Object.hasOwn(RETIRES, outcome)
    ? RETIRES[outcome]
    : undefined;
