/** A capture's comment box is open, with the user in it, from the press that attaches the
 *  area: what they type while the picture is drawn is the comment's, and the picture,
 *  which shows nothing of the box, joins it. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { LONG_PAGE } from "../../harness/serve.ts";
import { holdRoutes, openPage, sending } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { BOX } from "./helpers.ts";
import { openCaptureArea } from "../../harness/actions.ts";

const RENDERER = "**/snapdom.esm.js";
const WORDS = "why is this wrapped";
const PICTURE = ".lf-compose-media-item img";

async function capture(page: Page, target: Locator, nested = false) {
  await target.scrollIntoViewIfNeeded();
  await openCaptureArea(page, nested);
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

test(
  "a capture of a diff's line keeps its box out of the diff, and the user in it",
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
    });
    await page.keyboard.type("while ");
    await expect(page.locator(PICTURE)).toHaveAttribute("src", /\/media\//);
    await page.keyboard.type("after");
    await expect(field).toBeFocused();
    await expect(field).toHaveJSProperty("value", "before while after");
    expect((await diff.boundingBox())!.height).toBe(height);
    await expect(diff.locator(BOX)).toHaveCount(0);
    await expect(page.locator('[data-lf-mark~="pending"]')).toHaveCount(0);
    await sending(page, "the capture", () => page.keyboard.press("Enter"));
    await expect(diff).toContainText("before while after");
  },
);

test("the page takes presses while a capture is drawn", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  const field = page.locator(BOX);
  await holdRoutes(page, RENDERER, async (held) => {
    await capture(page, page.locator("#p3"));
    await held;
    await page.keyboard.type(WORDS);
    await page.locator("#p1").click({ position: { x: 4, y: 4 } });
    await expect(field).toHaveCount(0);
  });
  await page.locator("#p3").click({ modifiers: ["Alt"] });
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("value", WORDS);
  await expect(page.locator(PICTURE)).toHaveAttribute("src", /\/media\//);
});

test(
  "nothing of Design mode's aim is on the page while a capture is drawn",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    await openPage(page, served.url);
    const aimed = page.locator("[data-lf-aimed]");
    await page.keyboard.press("l");
    await page.locator("#p3").hover();
    await expect(aimed).toHaveCount(1);
    await holdRoutes(page, RENDERER, async (held) => {
      await capture(page, page.locator("#p3"), true);
      await held;
      await expect(page.locator(BOX)).toBeFocused();
      await expect(aimed).toHaveCount(0);
    });
    await expect(page.locator(PICTURE)).toHaveAttribute("src", /\/media\//);
    await page.locator("#p1").hover();
    await expect(aimed).toHaveCount(1);
  },
);
