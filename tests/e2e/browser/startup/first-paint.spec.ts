/** The page's words while the runtime loads (`browser/runtime/first-paint.ts`): where they
 *  stand, what the reader can do with them, and the arrivals that show none. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { exampleMediaDir } from "../../harness/session.ts";
import { holdRoutes, refuse, waitUntilReady } from "../../harness/waits.ts";

const PICTURE = "media/051bee487bfb5d13.1800x746.png";
const files = {
  [PICTURE]: fs.readFileSync(path.join(exampleMediaDir(), "051bee487bfb5d13.png")),
};
const lines = (name: string, count: number) =>
  Array.from({ length: count }, (_, at) => `<p id="${name}${at}">Line ${at}.</p>`).join(
    "",
  );
const PAGE = leafPage(
  "Words first",
  `<h1>Words first</h1>
  <img id="wide" src="/${PICTURE}" alt="Release notes">
  <p id="under-wide">Under a picture as wide as the column.</p>
  <img id="short" src="/${PICTURE}" alt="Release notes">
  <p id="under-short">Under a picture kept to 120 pixels high.</p>
  <lf-group id="pick-group" label="Which one?"><lf-options id="pick"><lf-option id="one" label="One"><strong>One</strong></lf-option><lf-option id="two" label="Two"><strong>Two</strong></lf-option></lf-options></lf-group>
  <p id="under-options">Under a question.</p>
  <lf-group id="done-group" label="Which stays?"><lf-options id="done" settled><lf-option id="kept" label="Kept" selected><strong>Kept</strong></lf-option><lf-option id="left" label="Left"><strong>Left</strong></lf-option></lf-options></lf-group>
  <p id="under-settled">Under a settled question.</p>
  <lf-tabs id="tabs"><lf-tab id="first" label="First"><p>First panel.</p></lf-tab><lf-tab id="second" label="Second"><p id="second-words">Second panel.</p></lf-tab></lf-tabs>
  <button id="press" onclick="window.pressed = true">Press</button>
  ${lines("line", 60)}`,
  {
    head: "<style>#wide { max-width: 100% } #short { max-width: 100%; max-height: 120px }</style>",
  },
);

const tops = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [
        "under-wide",
        "under-short",
        "under-options",
        "under-settled",
        "line0",
        "line59",
      ].map((id) => [
        id,
        Math.round(document.getElementById(id)!.getBoundingClientRect().top),
      ]),
    ),
  );

/** Open `url` with the runtime held, run `held` on what shows, then let the page start. */
async function early(page: Page, url: string, held: () => Promise<void>) {
  await holdRoutes(page, "**/leaf.js", async (asked) => {
    await page.goto(url, { waitUntil: "commit" });
    await asked;
    await held();
  });
  await waitUntilReady(page);
}

test("the words show before the runtime and stand where it draws them", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE, { files });
  let before = {};
  let scrolled = 0;
  await early(page, served.url, async () => {
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator("#second-words")).toBeHidden();
    await page.mouse.move(200, 300);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(400);
    scrolled = await page.evaluate(() => scrollY);
    before = await tops(page);
    // The reader can scroll the copy and nothing more.
    await page.locator("#press").dispatchEvent("click");
    expect(
      await page.evaluate(() => (window as Window & { pressed?: boolean }).pressed),
    ).toBeUndefined();
    await expect(page.locator("body > main")).toHaveAttribute("inert", "");
  });
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);
  expect(await tops(page)).toEqual(before);
  await expect(page.locator("body > main")).toHaveCount(1);
  await page.locator("#short").scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      page.evaluate(() => [...document.images].every(({ complete }) => complete)),
    )
    .toBe(true);
  // A picture takes the size its page gives it, in its own shape.
  const { width, height } = (await page.locator("#short").boundingBox())!;
  expect(height).toBe(120);
  expect(Math.abs(width - (120 * 1800) / 746)).toBeLessThanOrEqual(1);
});

test("an arrival with a place to land on shows no words until it is there", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE, { files });
  const blank = () => expect(page.locator("h1")).toHaveCount(0);
  await test.step("a link to a place in the page", async () => {
    await early(page, `${served.url}#line59`, blank);
  });
  await test.step("a tab that has shown the page before", async () => {
    await page.getByRole("tab", { name: "Second" }).click();
    await page.goto("about:blank");
    await early(page, served.url, blank);
    await expect(page.locator("#second-words")).toBeVisible();
  });
});

test("a page whose early words fail to load starts without them", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE, { files });
  await page.route("**/runtime/first-paint.js", refuse);
  await page.goto(served.url);
  await waitUntilReady(page);
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-startup-error", /.*/);
});
