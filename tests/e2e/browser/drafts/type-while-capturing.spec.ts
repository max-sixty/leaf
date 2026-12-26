/** A capture's comment box is open, with the user in it, from the press that attaches the
 *  area: what they type while the picture is drawn is the comment's, and the picture,
 *  which shows nothing of the box, joins it. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { LONG_PAGE } from "../../harness/serve.ts";
import { holdRoutes, openPage } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { openCaptureArea } from "../threads/support.ts";
import { BOX } from "./helpers.ts";

const RENDERER = "**/snapdom.esm.js";
const WORDS = "why is this wrapped";
const PICTURE = ".lf-compose-media-item img";

async function capture(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await openCaptureArea(page);
  const area = (await target.boundingBox())!;
  await page.mouse.move(area.x + 2, area.y + 2);
  await page.mouse.down();
  await page.mouse.move(area.x + 200, area.y + area.height - 2, { steps: 4 });
  await page.mouse.up();
}

test(
  "letters typed and a send pressed while a capture is drawn go with its picture",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    const before = await served.readEvents();
    const field = page.locator(BOX);
    await holdRoutes(page, RENDERER, async (held) => {
      await capture(page, page.locator("#p3"));
      await page.keyboard.type(WORDS);
      await held;
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", WORDS);
      await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
      await page.keyboard.press("Enter");
      await expect(
        page.locator(".lf-anchored-comment-box .lf-compose-submit"),
      ).toHaveAttribute("aria-busy", "true");
      expect(await served.readEvents()).toEqual(before);
    });
    await expect
      .poll(async () =>
        (await served.readEvents())
          .slice(before.length)
          .map((event) => String(event["text"])),
      )
      .toEqual([
        expect.stringMatching(
          new RegExp(`^${WORDS}\n\n!\\[Attached image\\]\\(/media/`),
        ),
      ]);
    // The box goes as the picture lands, taking the words it sent.
    await consumeBrowserErrors(page, ({ code }) => code === "words-left-screen");
  },
);

test.describe("in a diff", () => {
  // The diff makes room for the box as the picture lands, as it does for any comment.
  test.use({ watchShifts: false });
  test(
    "a capture of a diff's line is drawn before the comment shows in the diff",
    { tag: ["@firefox", "@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(PANEL_PAGE);
      await openPage(page, served.url);
      const diff = page.locator("#how-patch");
      const field = page.locator(BOX);
      const height = (await diff.boundingBox())!.height;
      await holdRoutes(page, RENDERER, async (held) => {
        await capture(page, diff);
        await held;
        await page.keyboard.type("before ");
        await expect(field).toHaveJSProperty("value", "before ");
        expect((await diff.boundingBox())!.height).toBe(height);
        await expect(diff.locator(BOX)).toHaveCount(0);
        await expect(page.locator('[data-lf-mark~="pending"]')).toHaveCount(0);
      });
      await expect(page.locator(PICTURE)).toHaveAttribute("src", /\/media\//);
      await expect(diff.locator(BOX)).toBeFocused();
      await expect(page.locator('[data-lf-mark~="pending"]')).toHaveCount(1);
      await page.keyboard.type("after");
      await expect(field).toHaveJSProperty("value", "before after");
    },
  );
});

test("putting a capture's box away while its picture is drawn gives the page back", async ({
  page,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const field = page.locator(BOX);
  await holdRoutes(page, RENDERER, async (held) => {
    await capture(page, page.locator("#p3"));
    await held;
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(page.locator("html")).not.toHaveAttribute("data-lf-capture-area", "");
  });
  await expect(page.locator(".lf-anchored-comment-box-rest")).toContainText(
    "Attached image",
  );
  await page.keyboard.press("c");
  await expect(field).toBeFocused();
  await expect(page.locator(PICTURE)).toBeVisible();
});
