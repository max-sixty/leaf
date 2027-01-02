/* What deciding an `lf-suggestion` does, one rule for the server's reading of the log and
   the browser's: the user's decision stands at the suggestion's `decide`, and its outcome
   takes one of the two slots off the page. */

export const SUGGESTION = "lf-suggestion";

const RETIRES: Readonly<Record<string, string>> = {
  accept: "lf-old",
  reject: "lf-new",
};

/** The slots a suggestion holds. */
export const SLOTS: readonly string[] = Object.values(RETIRES);

/** The slot tag that `outcome` takes off the page, or undefined where it is no outcome. */
export const retiredSlot = (outcome: unknown): string | undefined =>
  typeof outcome === "string" && Object.hasOwn(RETIRES, outcome)
    ? RETIRES[outcome]
    : undefined;

/** The word for what a suggestion does, by whether it has words to take out (`old`) and
 *  to put in (`put`). */
export const suggestionWord = (old: unknown, put: unknown) =>
  !put ? "deletion" : old ? "rewrite" : "insertion";
