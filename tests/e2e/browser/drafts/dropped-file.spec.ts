/** A file dropped on a box from outside the browser: a picture goes the way a pasted one
 *  does, wherever on the box it lands and whether or not the user was in it, and a text
 *  file puts its words in. Only Chromium lets a test drop a real file. */
import type { Page, TestInfo } from "playwright/test";
import fs from "node:fs";
import { center, openDevtools, panelField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { QUESTION_PAGE } from "../../harness/pages.ts";
import { LONG_PAGE } from "../../harness/serve.ts";
import { compose, openPage } from "../../harness/waits.ts";
import { SAMPLE_PNG } from "./helpers.ts";

async function dropFile(
  page: Page,
  info: TestInfo,
  name: string,
  content: string | Buffer,
  [x, y]: readonly [number, number],
): Promise<void> {
  const file = info.outputPath(name);
  fs.writeFileSync(file, content);
  const cdp = await openDevtools(page);
  for (const type of ["dragEnter", "dragOver", "drop"] as const)
    await cdp.send("Input.dispatchDragEvent", {
      type,
      x,
      y,
      data: { items: [], files: [file], dragOperationsMask: 1 },
    });
}

test("a picture dropped on a box stands in it, and a text file puts its words in", async ({
  page,
  serve,
}, info) => {
  await openPage(page, (await serve(LONG_PAGE)).url);
  const pictures = page.getByRole("button", { name: "Remove image" });

  // On the panel's empty box, which the user isn't in.
  const reply = panelField(page);
  await dropFile(page, info, "door.png", SAMPLE_PNG, await center(reply));
  await expect(pictures).toHaveCount(1);
  await expect(reply).toBeFocused();

  await compose(page, "#p3");
  const comment = page.locator("leaf-text:focus");
  const box = await comment.elementHandle();
  await page.keyboard.type("See this ");
  const send = page.locator(".lf-compose-submit:visible").first();
  for (const [count, at] of [
    [1, comment],
    [2, send],
  ] as const) {
    await dropFile(page, info, "door.png", SAMPLE_PNG, await center(at));
    await expect(
      page.locator(".lf-compose-seat", { has: comment }).getByRole("button", {
        name: "Remove image",
      }),
    ).toHaveCount(count);
  }
  await expect(comment).toHaveJSProperty("value", "See this ");

  await dropFile(page, info, "note.txt", "door", await center(comment));
  await expect
    .poll(() => box!.evaluate((field) => (field as HTMLInputElement).value))
    .toContain("door");
});

test("a box that takes no picture says so of a dropped one", async ({
  page,
  serve,
}, info) => {
  await openPage(page, (await serve(QUESTION_PAGE)).url);
  const box = page.locator("#jobs .lf-compose-seat").first();
  await dropFile(
    page,
    info,
    "door.png",
    SAMPLE_PNG,
    await center(box.locator("leaf-text")),
  );
  await expect(box.locator(".lf-compose-error")).toHaveText(
    "Images can’t go in an answer",
  );
  await expect(box.getByRole("button", { name: "Remove image" })).toHaveCount(0);
});
