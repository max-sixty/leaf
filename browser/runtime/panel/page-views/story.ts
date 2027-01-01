/* What the page's views say alike of a stretch of the page: how its words changed, how
 * often, and where its past revisions open. */
import type { Html } from "/vendor/effect-ui.js";
import { alignInlineText, type TextRun } from "../../shared/text-alignment.js";
import { pageUrl } from "../../state/context.js";

/** A rewrite's unchanged stretches cut to the words beside what changed. */
const KEPT = 36;
const trimmed = (runs: readonly TextRun[]) =>
  runs.map((run, i) => {
    if (run.kind !== "same" || run.text.length < KEPT * 2) return run;
    const head = i ? run.text.slice(0, KEPT).replace(/\S*$/, "") : "";
    const tail = i < runs.length - 1 ? run.text.slice(-KEPT).replace(/^\S*/, "") : "";
    return { ...run, text: `${head}…${tail}` };
  });
/** The words of a rewrite, for a `lf-redline`. */
export const redline = <Msg>(h: Html.H<Msg>, was: string, is: string) =>
  trimmed(alignInlineText(was, is)).map(({ kind, text }) =>
    kind === "same" ? text : (kind === "delete" ? h.del : h.ins).children(text),
  );

export const times = (count: number) =>
  count === 1 ? "once" : count === 2 ? "twice" : `${count} times`;

/** The page as it was in a revision, which stays as the page moves on. */
export const revisionUrl = (activation: string) =>
  pageUrl(`revisions/${activation}.html?pin`);

// Kept, since making a format costs far more than using one.
export const DAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
