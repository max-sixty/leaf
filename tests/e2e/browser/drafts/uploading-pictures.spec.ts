/** A picture the user pastes stands in its box from the paste, at the size it keeps,
 *  so nothing around it moves again as its upload ends. */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { LONG_PAGE } from "../../harness/pages.ts";
import type { ServeFixture } from "../../harness/serve.ts";
import {
  allowClipboard,
  compose,
  holdRoutes,
  openPage,
  rendered,
} from "../../harness/waits.ts";

const WORDS = "The heading wraps here";

const FLEET =
  '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  "<title>Fleet</title></head><body>" +
  '<main class="layout-workspace"><lf-fleet id="fleet" answers="fleet-answers"></lf-fleet></main>' +
  "</body></html>";

interface FrameWatchWindow extends Window {
  framesSeen?: string[];
}

async function pasteOrangePng(
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  await allowClipboard(page.context());
  await page.evaluate(
    async ([w, h]: readonly [number, number]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("missing 2d canvas context");
      ctx.fillStyle = "rgb(255, 128, 64)";
      ctx.fillRect(0, 0, w, h);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (png) => (png ? resolve(png) : reject(new Error("canvas.toBlob failed"))),
          "image/png",
        );
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    },
    [width, height] as const,
  );
  await page.keyboard.press("ControlOrMeta+v");
}

async function openNewSession(
  page: Page,
  serve: ServeFixture,
): Promise<{ readonly field: Locator; readonly below: Locator }> {
  const served = await serve(FLEET, { packages: ["ui", "fleet"], reading: false });
  await openPage(page, served.url);
  await page.getByRole("button", { name: "New session" }).click();
  const dialog = page.getByRole("dialog", { name: "New session" });
  const field = dialog
    .getByRole("group", { name: "Prompt", exact: true })
    .and(dialog.locator("leaf-text"));
  const below = dialog.getByLabel("Repository");
  return { field, below };
}

async function openCommentBox(
  page: Page,
  serve: ServeFixture,
): Promise<{ readonly field: Locator; readonly below: Locator }> {
  const served = await serve(LONG_PAGE);
  await openPage(page, served.url);
  await compose(page, "#p3");
  const field = page.locator(".lf-response-control");
  return { field, below: field };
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
      const { field, below } = await box.open(page, serve);
      await expect(field).toBeFocused();
      await page.keyboard.type(WORDS);

      const picture = page.locator(".lf-compose-media-item img");
      let mediaUploaded: Promise<unknown> | undefined;
      await holdRoutes(page, "**/api/media", async (held) => {
        await pasteOrangePng(page, 240, 120);
        await held;
        await expect(picture).toHaveJSProperty("naturalWidth", 240);

        await below.focus();
        // Record each distinct place the pictures and `below` stand in, frame by frame,
        // along with whether every picture has its pixels.
        await below.evaluate((node) => {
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
              below: place(node),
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
      if (below === field) {
        await expect(field).toHaveJSProperty("value", `${WORDS}leaf`);
      } else {
        await expect(field).toHaveJSProperty("value", WORDS);
        await expect(below).toHaveValue("leaf");
      }
    },
  );
}
