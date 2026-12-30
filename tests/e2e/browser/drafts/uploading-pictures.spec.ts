/** A picture the user pastes stands in its box from the paste, at the size it keeps,
 *  so nothing around it moves again as its upload ends. */
import type { Locator, Page, Route } from "playwright/test";
import { pastePngFromClipboard, textField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import { compose, holdFetches, openPage, rendered } from "../../harness/waits.ts";

const WORDS = "The heading wraps here";

const FLEET =
  '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  "<title>Fleet</title></head><body>" +
  '<main class="layout-workspace"><lf-fleet id="fleet" answers="fleet-answers"></lf-fleet></main>' +
  "</body></html>";

interface FrameWatchWindow extends Window {
  framesSeen?: string[];
}

async function openNewSession(page: Page, serve: ServeFixture): Promise<Locator> {
  const served = await serve(FLEET, { packages: ["ui", "fleet"], reading: false });
  await openPage(page, served.url);
  await page.getByRole("button", { name: "New session" }).click();
  const dialog = page.getByRole("dialog", { name: "New session" });
  return textField(dialog, { name: "Prompt", exact: true });
}

async function openCommentBox(page: Page, serve: ServeFixture): Promise<Locator> {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await compose(page, "#p3");
  return page.locator(".lf-response-control");
}

const BOXES = [
  { name: "new session", open: openNewSession },
  { name: "comment", open: openCommentBox },
] as const;

for (const box of BOXES) {
  test(
    `a pasted picture stands at once and its upload moves nothing (${box.name})`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const field = await box.open(page, serve);
      await expect(field).toBeFocused();
      await page.keyboard.type(WORDS);

      const picture = page.locator(".lf-compose-media-item img");
      let mediaUploaded: Promise<unknown> | undefined;
      await holdFetches(page, "/api/media", async (held) => {
        await pastePngFromClipboard(page, 240, 120);
        await held;
        await expect(picture).toHaveJSProperty("naturalWidth", 240);

        // Record each distinct place the pictures and the field stand in, frame by frame,
        // along with whether every picture has its pixels.
        await field.evaluate((node) => {
          const place = (el: Element) => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return [x, y, width, height];
          };
          const win = window as FrameWatchWindow;
          win.framesSeen = [];
          const look = () => {
            const pictures = [
              ...document.querySelectorAll<HTMLImageElement>(
                ".lf-compose-media-item img",
              ),
            ];
            const frame = JSON.stringify({
              field: place(node),
              pictures: pictures.map(place),
              drawn: pictures.every((img) => img.complete && img.naturalWidth),
            });
            if (win.framesSeen?.at(-1) !== frame) win.framesSeen?.push(frame);
            requestAnimationFrame(look);
          };
          look();
        });
        mediaUploaded = page.waitForResponse((response) =>
          response.url().endsWith("/api/media"),
        );
      });
      await mediaUploaded;

      await expect(page.getByRole("button", { name: "Remove image" })).toBeAttached();
      await rendered(page);
      const seen = await page.evaluate(
        () => (window as FrameWatchWindow).framesSeen ?? [],
      );
      expect(seen, seen.join("\n")).toHaveLength(1);
      await expect(picture).toHaveCount(1);

      await page.keyboard.type("leaf");
      await expect(field).toHaveJSProperty("value", `${WORDS}leaf`);
    },
  );
}

test("each attached picture's removal mark draws whole where the shelf scrolls", async ({
  page,
  serve,
}) => {
  const field = await openCommentBox(page, serve);
  const pictures = page.locator(".lf-compose-media-item");
  for (const count of [1, 2]) {
    await pastePngFromClipboard(page, 480, 240);
    await expect(pictures).toHaveCount(count);
    await expect(field).not.toHaveAttribute("aria-busy", "true");
  }
  const shelf = page.getByRole("group", { name: "Attachments" });
  await expect(shelf).toHaveAttribute("data-lf-more-after", "");
  // The fade every other scroller draws at a cut edge would cover the mark there.
  await expect(shelf).toHaveCSS("mask-image", "none");
});

test("a picture pasted while another uploads shows at once and lands beside it", async ({
  page,
  serve,
}) => {
  const field = await openCommentBox(page, serve);
  await expect(field).toBeFocused();
  await page.keyboard.type(WORDS);

  const held: Route[] = [];
  const arrived = Array.from({ length: 2 }, () => Promise.withResolvers<void>());
  await page.route("**/api/media", (route) => {
    held.push(route);
    arrived[held.length - 1]?.resolve();
  });
  const picture = page.locator(".lf-compose-media-item img");
  await pastePngFromClipboard(page, 240, 120);
  await arrived[0]!.promise;
  await expect(picture).toHaveCount(1);
  await pastePngFromClipboard(page, 120, 60);
  await expect(picture).toHaveCount(2);

  // The second arrives first, and still lands after the first.
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/media"));
  await arrived[1]!.promise;
  await held[1]!.continue();
  await answered;
  await held[0]!.continue();

  await expect(page.getByRole("button", { name: "Remove image" })).toHaveCount(2);
  await expect(picture).toHaveCount(2);
  const widths = await picture.evaluateAll((pictures) =>
    pictures.map((p) => (p as HTMLImageElement).naturalWidth),
  );
  expect(widths).toEqual([240, 120]);
  await expect(field).toHaveJSProperty("value", WORDS);
});
