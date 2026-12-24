/** Draw mode and Capture area, which take every press on the page
 *  (`annotations/composing/pointer-claim.ts`). */
import type { Page } from "playwright/test";
import { dispatchTouch, openDevtools } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, panelControl } from "../harness/waits.ts";

const SLIDER = leafPage(
  "A slider",
  '<p><input id="level" type="range" value="0" aria-label="Level" /></p>' +
    '<p id="words">Words under the slider.</p>',
  { head: "<style>#level { width: 300px; margin-block: 60px }</style>" },
);
const level = (page: Page) =>
  page.locator("#level").evaluate((input: HTMLInputElement) => input.value);

test.describe("by touch", () => {
  test.use({ hasTouch: true });

  test("a finger on a slider in Draw mode leaves the slider where it was", async ({
    page,
    serve,
    browserName,
  }) => {
    await openPage(page, (await serve(SLIDER)).url);
    const box = (await page.locator("#level").boundingBox())!;
    const y = box.y + box.height / 2;
    // Only Chromium's driver can drag a finger.
    const touch = browserName === "chromium" ? await openDevtools(page) : null;
    const across = async () => {
      if (!touch) return page.touchscreen.tap(box.x + 200, y);
      await dispatchTouch(touch, "touchStart", [[box.x + 20, y]]);
      for (let x = 40; x <= 200; x += 20)
        await dispatchTouch(touch, "touchMove", [[box.x + x, y]]);
      await dispatchTouch(touch, "touchEnd", []);
    };
    await page.keyboard.press("w");
    await across();
    if (touch) await expect(page.locator(".lf-drawing-mark")).toHaveCount(1);
    expect(await level(page)).toBe("0");
    // The first Escape puts away the box the stroke opened.
    if (touch) await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode");
    await across();
    expect(await level(page)).not.toBe("0");
  });
});

test("Escape from a capture opened in the Leaf menu returns the user to the page's control", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serve(SLIDER)).url);
  await page.locator("#level").focus();
  await (await panelControl(page, "group:annotate")).press("Enter");
  await page
    .locator('.lf-fp-item[data-lf-row="command:capture.area.open"]')
    .press("Enter");
  const area = page.getByRole("region", { name: "Capture area" });
  await expect(area).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(area).toBeHidden();
  await expect(page.locator("#level")).toBeFocused();
});
