/** How `lf-metric` lays its readings out where the page gives it little room or runs
 *  right to left. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf } from "../../harness/serve.ts";
import { openPage, resized } from "../../harness/waits.ts";

test("a metric reads in order on a right-to-left phone", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "metrics",
      '<h1 id="t">Readings</h1><div dir="rtl"><div id="figures">' +
        ["loss", "wait"]
          .map((key) => `<p><lf-metric source="ops" key="${key}"></lf-metric></p>`)
          .join("") +
        '</div><table><tbody><tr><th scope="row">' +
        "name ".repeat(30) +
        '</th><td>12</td><td><lf-metric source="ops" key="loss" view="spark">' +
        "</lf-metric></td></tr></tbody></table></div>",
    ),
    { packages: ["monitoring"] },
  );
  await runLeaf(
    [
      "data",
      "set",
      served.pageDir,
      "ops",
      "--text",
      JSON.stringify({
        at: "2026-12-11T09:15:35Z",
        metrics: {
          loss: { value: -1234, unit: "£" },
          wait: { value: 0.084, unit: "s" },
        },
      }),
    ],
    isolatedSession.env,
  );
  await openPage(page, served.url);
  await resized(page, 390, 844);

  const read = await page.evaluate(() => {
    const inOrder = (figure: Element): boolean => {
      const walk = document.createTreeWalker(figure, NodeFilter.SHOW_TEXT);
      const lefts: number[] = [];
      for (
        let node = walk.nextNode() as Text | null;
        node;
        node = walk.nextNode() as Text | null
      ) {
        for (let n = 0; n < node.length; n += 1) {
          const range = document.createRange();
          range.setStart(node, n);
          range.setEnd(node, n + 1);
          lefts.push(range.getBoundingClientRect().left);
        }
      }
      return lefts.every((left, n) => n === 0 || left >= lefts[n - 1]!);
    };
    const spark = document.querySelector("td lf-metric");
    if (!spark?.firstElementChild) throw new Error("missing spark metric");
    return {
      figures: [...document.querySelectorAll("#figures .lf-metric-value")].map(
        (figure) => [figure.textContent, inOrder(figure)],
      ),
      said: spark.textContent,
      inside:
        spark.firstElementChild.getBoundingClientRect().bottom <=
        spark.getBoundingClientRect().bottom + 1,
    };
  });

  expect(read).toEqual({
    figures: [
      ["-1,234£", true],
      ["84\u00a0ms", true],
    ],
    said: "no data",
    inside: true,
  });
});

test("a chosen answer and a metric's bar print without background graphics", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "marks",
      '<h1>Marks</h1><label id="on"><input type="radio" name="route" checked> Page</label>' +
        '<lf-metric source="ops" key="pool" view="bar" max="100"></lf-metric>',
    ),
    { packages: ["monitoring"] },
  );
  await runLeaf(
    [
      "data",
      "set",
      served.pageDir,
      "ops",
      "--text",
      JSON.stringify({
        at: "2026-12-11T09:15:35Z",
        metrics: { pool: { value: 57, unit: "%" } },
      }),
    ],
    isolatedSession.env,
  );
  await openPage(page, served.url);
  for (const mark of ["#on input", ".lf-metric-bar"])
    await expect(page.locator(mark)).toHaveCSS("print-color-adjust", "exact");
});
