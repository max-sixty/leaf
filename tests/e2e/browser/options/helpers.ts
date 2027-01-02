/** Readings of options and the user's answers shared across the options specs. */
import type { Locator } from "playwright/test";
import { leafPage, type ServedPage } from "../../harness/serve.ts";

export const ground = (locator: Locator) =>
  locator.evaluate((el) => getComputedStyle(el).backgroundColor);

interface Action {
  readonly kind: "action";
  readonly id: string;
  readonly author: string;
  readonly widget: string;
  readonly verb: string;
  readonly detail: { readonly value: readonly string[] | null };
}

/** The page's logged widget actions, in the order the log holds them. */
export async function loggedActions(served: ServedPage): Promise<Action[]> {
  return (await served.readEvents()).filter(
    (event) => event.kind === "action",
  ) as unknown as Action[];
}

/** What each logged action says its widget holds. */
export const loggedValues = async (served: ServedPage) =>
  (await loggedActions(served)).map((action) => action.detail.value);

/** A mark's corner radius as a fraction of its box: half is a circle. */
export const markCorner = (mark: Locator) =>
  mark.evaluate((el) => {
    const style = getComputedStyle(el, "::before");
    const radius = style.borderTopLeftRadius;
    return radius.endsWith("%")
      ? Number.parseFloat(radius) / 100
      : Number.parseFloat(radius) / Number.parseFloat(style.width);
  });

export const ROW_OPTIONS_PAGE = leafPage(
  "row options",
  `<h1 id="h">The run</h1>
<lf-group id="when-decision" label="When should it run?"><h2 id="when-decision-h">When should it run?</h2>
<lf-options id="when">
  <lf-option id="wh-night">At night, while the deploy queue is empty and nobody is
  waiting on the build, so a failure costs nobody an afternoon, though nobody is awake
  to see it fail either, and the morning starts with whatever it left behind</lf-option>
  <lf-option id="wh-day">During the day, when someone is watching it</lf-option>
</lf-options></lf-group>`,
);
