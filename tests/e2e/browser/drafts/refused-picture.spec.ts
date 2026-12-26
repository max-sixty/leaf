/** Of several pictures pasted or dropped at once, the ones Leaf takes stand in the box,
 *  and the box says whole which one it didn't take and why, over all the words it holds. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { LONG_PAGE } from "../../harness/serve.ts";
import { compose, holdRoutes, openPage, rendered } from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";

const LINES = ["What the light does", "in the hall", "at four"];
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const COMMENT = {
  kind: "comment",
  author: "user",
  id: "a".repeat(32),
  revision: 1,
  anchor: { section: "p3", element: "p3" },
  text: "Which lamp?",
} as const;

// No browser lets a page put several pictures on the clipboard, and only Chromium lets a
// test drop a real file (dropped-file.spec.ts). So the real paste is handed the pictures
// as it arrives, or a drop of them takes its place, still the user's own act.
async function giveThree(page: Page, way: "pasted" | "dropped"): Promise<void> {
  await page.evaluate(
    ({ png, dropped }) => {
      const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      const pictures = new DataTransfer();
      for (const [name, type] of [
        ["door.png", "image/png"],
        ["garden plan.tiff", "image/tiff"],
        ["window.png", "image/png"],
      ] as const)
        pictures.items.add(new File([bytes], name, { type }));
      addEventListener(
        "paste",
        (paste) => {
          if (!dropped) {
            Object.defineProperty(paste, "clipboardData", { value: pictures });
            return;
          }
          paste.preventDefault();
          paste.stopImmediatePropagation();
          paste.target!.dispatchEvent(
            new DragEvent("drop", {
              bubbles: true,
              cancelable: true,
              composed: true,
              dataTransfer: pictures,
            }),
          );
        },
        { capture: true, once: true },
      );
    },
    { png: PNG, dropped: way === "dropped" },
  );
  await page.keyboard.press("ControlOrMeta+v");
}

for (const { box, enter, way } of [
  { box: "comment box", enter: (page: Page) => compose(page, "#p3") },
  {
    box: "thread card",
    enter: async (page: Page) => {
      await page.locator('[data-lf-margin-for="p3"] .lf-margin-marker').click();
      await page.locator(".lf-margin-preview leaf-text").click();
    },
  },
  {
    box: "panel",
    enter: async (page: Page) => {
      await page.keyboard.press("g");
      await page.keyboard.press("Shift+C");
    },
  },
].flatMap((at) => [
  { ...at, way: "pasted" as const },
  { ...at, way: "dropped" as const },
]))
  test(
    `a refused picture leaves the ones ${way} with it in the ${box}`,
    { tag: way === "dropped" ? ["@firefox", "@webkit"] : "@firefox" },
    async ({ page, serve }) => {
      const served = await serve(LONG_PAGE, {
        events: box === "thread card" ? [COMMENT] : [],
      });
      await openPage(page, served.url);
      const sent = (await served.readEvents()).length;
      await enter(page);
      const field = page.locator("leaf-text:focus");
      await expect(field).toHaveCount(1);
      for (const [at, line] of LINES.entries()) {
        if (at) await page.keyboard.press("Shift+Enter");
        await page.keyboard.type(line);
      }

      await holdRoutes(page, "**/api/media", async (held) => {
        await giveThree(page, way);
        await held;
        await page.keyboard.press("Enter");
      });
      const error = page.locator(".lf-compose-error:visible");
      await expect(error).toHaveText(
        "garden plan.tiff not added — image type must be one of: GIF, JPEG, PNG, WEBP",
      );
      const pictures = page.getByRole("button", { name: "Remove image" });
      await expect(pictures).toHaveCount(2);
      await rendered(page);
      expect(
        await error.evaluate((cover) => {
          const words = document.createRange();
          words.selectNodeContents(cover);
          const said = [...words.getClientRects()].every(
            ({ left, right, top, bottom }) =>
              [
                [left + 1, top + 1],
                [right - 1, bottom - 1],
              ].every(([x, y]) => cover.contains(document.elementFromPoint(x!, y!))),
          );
          const over = cover.getBoundingClientRect();
          const draft = cover.parentElement!.querySelector("leaf-text")!;
          const under = draft.getBoundingClientRect();
          return {
            said,
            covers: over.top <= under.top + 1 && over.bottom >= under.bottom - 1,
          };
        }),
      ).toEqual({ said: true, covers: true });
      // The Send pressed meanwhile was for all three.
      expect(await served.readEvents()).toHaveLength(sent);

      await page.keyboard.press("ArrowLeft");
      await expect(error).toHaveCount(0);
      await expect(field).toHaveJSProperty("value", LINES.join("\n"));
      await expect(pictures).toHaveCount(2);
      await consumeBrowserErrors(page, httpErrorConsole(400));
    },
  );
