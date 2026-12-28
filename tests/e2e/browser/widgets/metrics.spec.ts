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
        ["loss", "wait", "queue"]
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
          queue: { value: -3, unit: "طلب" },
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
    const partLeft = (figure: Element, part: string) =>
      figure.querySelector(part)!.getBoundingClientRect().left;
    const spark = document.querySelector("td lf-metric");
    if (!spark?.firstElementChild) throw new Error("missing spark metric");
    return {
      figures: [...document.querySelectorAll("#figures .lf-metric-value")].map(
        (figure) => [
          figure.textContent,
          inOrder(figure.querySelector("bdi")!),
          partLeft(figure, "bdi") < partLeft(figure, ".lf-metric-unit"),
        ],
      ),
      said: spark.textContent,
      inside:
        spark.firstElementChild.getBoundingClientRect().bottom <=
        spark.getBoundingClientRect().bottom + 1,
    };
  });

  expect(read).toEqual({
    figures: [
      ["-1,234£", true, true],
      ["84\u00a0ms", true, true],
      ["-3\u00a0طلب", true, false],
    ],
    said: "no data",
    inside: true,
  });
});
