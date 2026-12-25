/** Selectors and gestures the reaction specs share. */
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../../in_page/focus.ts";
import { expect } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { leafPage, type ServedPage } from "../../harness/serve.ts";
import { select } from "../../harness/waits.ts";
import { boxOf } from "../widgets/helpers.ts";

export const focus = inPage<typeof Focus>("tests/in_page/focus.js");

export const BAR = ".lf-anchored-comment-box";
/** The bar the user raised, not the empty one that may rest beside a focused element. */
export const RAISED_BAR = `${BAR}:not([data-lf-rest])`;
export const MARGIN_RESPONSES = '[data-lf-margin-entry-owner="responses"]';
export const THREAD_MARKER =
  '.lf-margin-cluster .lf-margin-marker[data-lf-kinds~="comment"]';

export const PART_DIAGRAM_PAGE = leafPage(
  "diagram parts",
  `
<h1 id="t">Request path</h1>
<lf-diagram id="flow"><pre>
graph LR
  S[Start request] --> H[Handle request] --> U[Result]
</pre></lf-diagram>
`,
);

export const reactionOn = (scope: Locator, emoji: string) =>
  scope.locator(`.lf-react[data-lf-emoji="${emoji}"]`);

export const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });

export const focusVisible = (control: Locator) =>
  control.evaluate((node) => node.matches(":focus-visible"));

export async function lastEvent(served: ServedPage) {
  const event = (await served.readEvents()).at(-1);
  if (!event) throw new Error("the log is empty");
  return event;
}

/** Drag across most of one paragraph. */
export async function selectParagraph(page: Page, selector: string): Promise<void> {
  const box = await boxOf(page.locator(selector));
  await select(
    page,
    [box.x + 4, box.y + 6],
    [box.x + box.width - 8, box.y + box.height - 6],
    16,
  );
}

/** Press `s`, wait for `hints` hints, and return the code nearest `selector`. */
export async function hintCode(
  page: Page,
  selector: string,
  hints: number,
): Promise<string> {
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).toHaveCount(hints);
  return page.locator(selector).evaluate((node) => {
    const target = node.getBoundingClientRect();
    const away = (hint: Element) => {
      const box = hint.getBoundingClientRect();
      return Math.hypot(box.left - target.left, box.top - target.top);
    };
    const [nearest] = [
      ...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint"),
    ].sort((a, b) => away(a) - away(b));
    const code = nearest?.dataset["lfHintCode"];
    if (!code) throw new Error("missing nearest hint code");
    return code;
  });
}

/** Wait for the margin to show a thread marker at exactly `targets`, then read the words
 *  in the comment highlight (whitespace dropped) and how many boxes wear a mark. */
export async function painted(page: Page, targets: readonly string[]) {
  const read = () =>
    page.evaluate((markers) => {
      const marks = [...(CSS.highlights.get("lf-mark") ?? [])];
      return {
        washed: marks.map((range) => range.toString().replace(/\s/g, "")).join(""),
        threads: [...document.querySelectorAll(markers)].map(
          (marker) =>
            marker.closest<HTMLElement>("[data-lf-margin-for]")?.dataset["lfMarginFor"],
        ),
        projected: document.querySelectorAll("[data-lf-mark]").length,
      };
    }, THREAD_MARKER);
  await expect.poll(async () => (await read()).threads).toEqual(targets);
  return read();
}
