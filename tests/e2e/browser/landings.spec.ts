/** A widget can use the result of a reveal in the same gesture. */
import type * as Landings from "../../in_page/landings.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, scrollSettled } from "../harness/waits.ts";

const landings = inPage<typeof Landings>("tests/in_page/landings.js");

const PAGE = leafPage(
  "Widget reveal",
  `
<h1>Widget reveal</h1>
<button id="press" type="button" style="position:fixed;top:1rem;right:1rem">Reveal the result</button>
<div style="height: 3000px"></div>
<p id="result">The result</p>
<div style="height: 1000px"></div>
`,
);

test(
  "reveal uses the new layout and lands in the click",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.url);

    const press = page.locator("#press");
    await landings.call("revealOnPress", press);
    await press.click();

    const at = Number(await press.getAttribute("data-at"));
    expect(at).toBeGreaterThan(2000);
    await scrollSettled(page);
    expect(await page.evaluate(() => window.scrollY)).toBe(at);

    const rawBottom = await press.getAttribute("data-bottom");
    expect(rawBottom).not.toBeNull();
    const dataBottom = Number(rawBottom);
    const resultBottom = await page
      .locator("#result")
      .evaluate((node) => node.getBoundingClientRect().bottom);
    expect(Math.abs(dataBottom - resultBottom)).toBeLessThanOrEqual(1);

    const inViewport = await page
      .locator("#result")
      .evaluate(
        (node) => node.getBoundingClientRect().bottom <= window.innerHeight + 1,
      );
    expect(inViewport).toBe(true);
  },
);

test("a landing leaves the room a page's own scroll-padding states at the foot", async ({
  page,
  serve,
}) => {
  const served = await serve(
    PAGE.replace("<h1>", "<style>html { scroll-padding-bottom: 300px }</style><h1>"),
  );
  await openPage(page, served.url);

  const press = page.locator("#press");
  await landings.call("revealOnPress", press);
  await press.click();
  await scrollSettled(page);

  const room = await page
    .locator("#result")
    .evaluate((node) => window.innerHeight - node.getBoundingClientRect().bottom);
  expect(room).toBeGreaterThanOrEqual(299);
});
