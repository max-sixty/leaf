/** Comments on the points of a chart. */
import { expect, test } from "../../harness/fixtures.ts";
import { lineKey } from "../drafts/helpers.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, resized } from "../../harness/waits.ts";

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

const about = (id: string, anchor: Record<string, string>) => ({
  kind: "comment",
  id,
  author: "user" as const,
  revision: 1,
  text: `About the ${id}.`,
  anchor,
});

// Both points, and both lines, are drawn, the second of each far below the window.
for (const drawn of ["points of a chart", "lines of a patch"] as const)
  test(
    `Resolve on one of two ${drawn} leaves the page where it is`,
    { tag: "@firefox" },
    async ({ page, serve }) => {
      const chart = drawn === "points of a chart";
      const anchors = chart
        ? ["point:0;x=1;y=90", "point:0;x=5;y=10"].map((part) => ({
            element: "subject",
            part,
          }))
        : ["line 5", "line 280"].map((line) => ({
            element: "subject",
            datum: lineKey("a.py", "new", line),
          }));
      const served = await serve(
        leafPage(
          "Two comments",
          "<h1>Review</h1>" +
            (chart
              ? `<lf-chart id="subject" data-height="1800"><pre>{
  ariaLabel: "Load by hour",
  marks: [Plot.dot([{hour: 1, load: 90}, {hour: 5, load: 10}], {x: "hour", y: "load", r: 8})],
}</pre></lf-chart>`
              : '<lf-diff id="subject" source="patch"></lf-diff>'),
        ),
        { events: [about("first", anchors[0]!), about("second", anchors[1]!)] },
      );
      if (!chart) {
        const added = Array.from({ length: 300 }, (_, i) => `+line ${i + 1}\n`).join(
          "",
        );
        await served.setData("patch", {
          files: [
            {
              path: "a.py",
              patch: `diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1,300 @@\n-old\n${added}`,
            },
          ],
        });
      }
      await resized(page, 1600, 900);
      await openPage(page, served.url);
      const first = page.locator('.lf-page-thread[data-lf-thread="first"]:visible');
      if (chart) await page.locator(".lf-margin-marker").first().click();
      else await page.keyboard.press("t");
      await expect(first).toContainText("About the first.");
      const where = () => page.evaluate(() => [scrollY, history.length]);
      const before = await where();
      await first.getByRole("button", { name: "Resolve thread", exact: true }).click();
      await expect(first).toHaveCount(0);
      await rendered(page);
      expect(await where()).toEqual(before);
      if (chart) await expect(page.locator(".lf-margin-preview")).toBeHidden();
      else await expect(page.locator("#subject .lf-resolved-summary")).toBeFocused();
    },
  );
