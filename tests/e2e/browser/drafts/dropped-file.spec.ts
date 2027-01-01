/** A file dropped on a box from outside the browser: a picture goes the way a pasted one
 *  does, wherever on the box it lands and whether or not the user was in it, a text file
 *  puts its words in, and the box says that it can't take any other. Only Chromium lets a
 *  test drop a real file. */
import type { Locator, Page, TestInfo } from "playwright/test";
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

// A drop made in the page, since a real file takes the type this machine gives it, and the
// types here are those of Windows with Excel and of Linux.
async function dropTyped(
  field: Locator,
  files: readonly (readonly [name: string, type: string, content: string | Buffer])[],
): Promise<void> {
  await field.evaluate(
    (node, made) => {
      const dataTransfer = new DataTransfer();
      for (const [name, type, encoded] of made) {
        const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
        dataTransfer.items.add(new File([bytes], name, { type }));
      }
      // At the start of the words.
      const { left, top, height } = node.getBoundingClientRect();
      node.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer,
          clientX: left + 2,
          clientY: top + height / 2,
        }),
      );
    },
    files.map(
      ([name, type, content]) =>
        [name, type, Buffer.from(content).toString("base64")] as const,
    ),
  );
}

test(
  "a box tells a text file dropped on it by what the file holds",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(LONG_PAGE)).url);
    const field = panelField(page);
    const refusal = page.locator(".lf-fp-field .lf-compose-error:visible");
    const REFUSED = "Files other than images can’t be attached";
    await field.click();
    await page.keyboard.type("See this");

    const csv = ["week.csv", "application/vnd.ms-excel", "day,hours"] as const;
    const pdf = [
      "quote.pdf",
      "application/pdf",
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n%%EOF\n",
    ] as const;
    for (const [file, words] of [
      [csv, "day,hours"],
      [["go.mod", "audio/x-mod", "module leaf"], "module leaf"],
      [
        ["menu.txt", "text/plain", Buffer.from("Caf\xe9 menu", "latin1")],
        "Caf\ufffd menu",
      ],
    ] as const) {
      await test.step(`${file[0]} goes in where it was dropped`, async () => {
        await dropTyped(field, [file]);
        await expect(field).toHaveJSProperty("value", `${words}See this`);
        await expect(refusal).toHaveCount(0);
        await page.keyboard.press("ControlOrMeta+z");
        await expect(field).toHaveJSProperty("value", "See this");
      });
    }
    for (const file of [
      ["week.zip", "", Buffer.from("PK\x03\x04\x14\x00\x00\x00", "latin1")],
      pdf,
      ["quote.rtf", "", "{\\rtf1\\ansi Door}"],
    ] as const) {
      await test.step(`${file[0]} is refused`, async () => {
        await dropTyped(field, [file]);
        await expect(refusal).toHaveText(REFUSED);
        await expect(field).toHaveJSProperty("value", "See this");
        // An edit lifts the refusal.
        await page.keyboard.type("!");
        await page.keyboard.press("Backspace");
        await expect(refusal).toHaveCount(0);
      });
    }
    await test.step("a drop of both puts in the one and refuses the other", async () => {
      await dropTyped(field, [pdf, csv]);
      await expect(refusal).toHaveText(REFUSED);
      await expect(field).toHaveJSProperty("value", "day,hoursSee this");
    });
  },
);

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
