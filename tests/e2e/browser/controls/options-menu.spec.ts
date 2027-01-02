/** The quiet ⋯ and the box it opens (`optionsMenu`, browser/runtime/shared/controls.ts),
 *  through `lf-shot`'s Image options: whose ⋯ a box stands by, where it stands in the
 *  window, and what the keyboard does in it. What each widget puts in its box is in that
 *  widget's own tests. */
import { boxOf } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { tabOnto } from "../../harness/waits.ts";
import {
  imageOptions,
  openShots,
  shotOf,
  shotPage,
} from "../shot-and-commands/helpers.ts";

test.use({ watchShifts: false });

const ROOM = '<div style="block-size: 800px"></div>';

test("the keyboard opens the box on the choice that stands, and Return and Escape go back to the ⋯", async ({
  browser,
  serve,
}) => {
  const { page } = await openShots(browser, serve, shotPage("One", shotOf("one")));
  const options = imageOptions(page.locator("#one"));
  const fit = page.getByRole("radio", { name: "Fit", exact: true });
  const actual = page.getByRole("radio", { name: "100%", exact: true });
  await tabOnto(options);
  await page.keyboard.press("Enter");
  await expect(fit).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(actual).toBeFocused();
  await expect(actual).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(actual).toHaveCount(0);
  await expect(options).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(actual).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actual).toHaveCount(0);
  await expect(options).toBeFocused();
});

test(
  "each box stands by its own ⋯, inside the window on the side with room",
  { tag: ["@webkit", "@firefox"] },
  async ({ browser, serve }) => {
    const { page } = await openShots(
      browser,
      serve,
      // Room to stand either ⋯ at either end of the window.
      shotPage("Two", ROOM + shotOf("one") + ROOM + shotOf("two") + ROOM),
      undefined,
      { viewport: { width: 320, height: 600 } },
    );
    for (const id of ["#one", "#two"])
      for (const edge of ["start", "end"] as const) {
        const options = imageOptions(page.locator(id));
        await options.evaluate((node, block) => {
          node.scrollIntoView({ block, behavior: "instant" });
          (node as HTMLElement).focus({ preventScroll: true });
        }, edge);
        await page.keyboard.press("Enter");
        const box = page.getByRole("group", { name: "Image options" });
        await expect(box).toHaveCount(1);
        const at = await boxOf(options);
        const opened = await boxOf(box);
        expect(opened.x).toBeGreaterThanOrEqual(0);
        expect(opened.x + opened.width).toBeLessThanOrEqual(320);
        expect(opened.y).toBeGreaterThanOrEqual(0);
        expect(opened.y + opened.height).toBeLessThanOrEqual(600);
        const gap =
          edge === "start"
            ? opened.y - (at.y + at.height)
            : at.y - (opened.y + opened.height);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThan(at.height);
        await page.keyboard.press("Escape");
        await expect(box).toHaveCount(0);
      }
  },
);
