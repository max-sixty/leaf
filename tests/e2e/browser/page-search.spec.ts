/** Page search (`annotations/composing/page-search.ts`) as the page changes under it. */
import type { Page } from "playwright/test";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";

const NOTES = leafPage(
  "Notes",
  ['<p id="opening">An opening line.</p>']
    .concat(
      Array.from({ length: 5 }, (_, n) => `<p id="p${n}">Note ${n} on the needle.</p>`),
    )
    .join("\n"),
);

/** The words each search mark covers, and the paragraph of the one the user stands on. */
const marks = (page: Page) =>
  page.evaluate(() => {
    const at = (name: string) =>
      [...(CSS.highlights.get(name) ?? [])].map(
        ({ startContainer }) => startContainer.parentElement?.closest("p")?.id,
      );
    return { all: at("lf-search-match"), active: at("lf-search-active") };
  });
const selection = (page: Page) => page.evaluate(() => String(getSelection()));

async function searching(page: Page, url: string) {
  await openPage(page, url);
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search page text" });
  await field.fill("needle");
  const status = page.locator(".lf-page-search-status");
  await expect(status).toHaveText("1 of 5");
  return { field, status };
}

test("the match stood on stays as the page gains one before it", async ({
  page,
  serve,
}) => {
  const { status } = await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  expect(await marks(page)).toEqual({
    all: ["p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
  await page.evaluate(() => {
    document.getElementById("opening")!.textContent = "An opening needle.";
  });
  await expect(status).toHaveText("4 of 6");
  expect(await marks(page)).toEqual({
    all: ["opening", "p0", "p1", "p2", "p3", "p4"],
    active: ["p2"],
  });
});

test("Enter selects nothing where the page has lost the match stood on", async ({
  page,
  serve,
}) => {
  const { field, status } = await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(status).toHaveText("3 of 5");
  // The press comes in the change's own task, before the page is searched again.
  await field.evaluate((element) => {
    (document.getElementById("p2")!.firstChild as Text).data = "Note 2 on the noodle.";
    element.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  });
  await expect(status).toHaveText("3 of 4");
  await expect(field).toBeFocused();
  expect((await marks(page)).active).toEqual(["p3"]);
  expect(await selection(page)).toBe("");
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toBe("needle");
});

test("n goes on to the next match after the page changes", async ({ page, serve }) => {
  await searching(page, (await serve(NOTES)).url);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect.poll(() => selection(page)).toBe("needle");
  await page.evaluate(() => {
    document.getElementById("opening")!.textContent = "Another opening line.";
  });
  await page.keyboard.press("n");
  await expect
    .poll(() =>
      page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("p")?.id),
    )
    .toBe("p2");
});

test("a search marks more matches than one call takes arguments", async ({
  page,
  serve,
}) => {
  const { status } = await searching(page, (await serve(NOTES)).url);
  await page.evaluate(() => {
    document.getElementById("p4")!.append(" needle".repeat(150_000));
  });
  await expect(status).toHaveText("1 of 150005");
  expect((await marks(page)).all).toHaveLength(150_005);
});
