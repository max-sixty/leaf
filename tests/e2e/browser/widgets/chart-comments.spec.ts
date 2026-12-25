/** Comments on the points of a chart. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

const SQUARES = leafPage(
  "A chart of squares",
  `<h1>Pools</h1><lf-chart id="pools" data-height="300"><pre>{
  ariaLabel: "Energy by pool and month",
  marks: [Plot.cell([0, 1, 2, 3, 4, 5].map((n) => ({month: n % 3, pool: n < 3 ? "a" : "b", kwh: n})), {x: "month", y: "pool", fill: "kwh"})],
}</pre></lf-chart>`,
);

test(
  "a comment after one on a chart's square goes on from that square",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(SQUARES)).url);
    const square = page.locator("#pools svg[role=img] rect").nth(4);
    await square.click({ modifiers: ["Alt"] });
    await page.keyboard.type("Why so high?");
    await page.mouse.move(5, 5);
    await page.keyboard.press("Enter");
    const card = page.locator(".lf-margin-preview");
    await expect(card).toContainText("Why so high?");
    await page.keyboard.press("Escape");
    await expect(card).toBeHidden();
    await expect(page.locator("#pools")).toBeFocused();
    await page.keyboard.press("c");
    await expect(card).toContainText("Why so high?");
    await page.keyboard.type("And the others?");
    await page.keyboard.press("Enter");
    await expect(card).toContainText("And the others?");
  },
);
