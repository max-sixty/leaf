/** What the user pastes or drops on the page with no box open goes to the box `c` opens. */
import { expect, test } from "../../harness/fixtures.ts";
import { LONG_PAGE } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";
import { SAMPLE_PNG } from "./helpers.ts";

const FIELD = ".lf-compose-seat leaf-text:focus-within";

for (const way of ["paste", "drop"] as const)
  test(
    `a picture the user ${way === "paste" ? "pastes" : "drops"} on the page goes to the page's comment box`,
    { tag: "@webkit" },
    async ({ page, serve }) => {
      await openPage(page, (await serve(LONG_PAGE)).url);
      const taken = await page.evaluate(
        ({ png, type }) => {
          const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
          const held = new DataTransfer();
          held.items.add(new File([bytes], "plan.png", { type: "image/png" }));
          const init = { bubbles: true, cancelable: true };
          const given =
            type === "paste"
              ? new ClipboardEvent("paste", init)
              : new DragEvent("drop", { ...init, dataTransfer: held });
          if (type === "paste")
            Object.defineProperty(given, "clipboardData", { value: held });
          document.body.dispatchEvent(given);
          return given.defaultPrevented;
        },
        { png: Buffer.from(SAMPLE_PNG).toString("base64"), type: way },
      );
      expect(taken).toBe(true);
      await expect(page.locator(".lf-compose-media-item img")).toHaveCount(1);
      await page.keyboard.type("Use this one");
      await expect(page.locator(FIELD)).toHaveJSProperty("value", "Use this one");
    },
  );

test(
  "words the user pastes on the page go to the page's comment box",
  { tag: "@webkit" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(LONG_PAGE)).url);
    await page.evaluate(() =>
      addEventListener(
        "paste",
        (paste) => {
          const held = new DataTransfer();
          held.setData("text/plain", "From my notes");
          Object.defineProperty(paste, "clipboardData", { value: held });
        },
        { capture: true, once: true },
      ),
    );
    await page.keyboard.press("ControlOrMeta+v");
    await expect(page.locator(FIELD)).toHaveJSProperty("value", "From my notes");
    await page.keyboard.type(", today");
    await expect(page.locator(FIELD)).toHaveJSProperty("value", "From my notes, today");
  },
);
