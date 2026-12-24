/** A widget with keys of its own writes nothing before the page's first element or after
 *  its last as the user comes and goes: Firefox then restyles the whole of that element,
 *  even for an empty text node. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage } from "../../harness/waits.ts";

test(
  "a widget's keys work while the user is in it, and write nothing at the page's edges",
  { tag: "@firefox" },
  async ({ isolatedSession, page, serve }) => {
    const pageFilesDir = path.join(isolatedSession.dir, "count");
    fs.mkdirSync(path.join(pageFilesDir, "widgets"), { recursive: true });
    fs.writeFileSync(
      path.join(pageFilesDir, "registry.json"),
      JSON.stringify({
        "lf-count": {
          description: "A count.",
          attributes: { properties: {}, required: ["id"] },
          content: "empty",
        },
      }),
    );
    fs.copyFileSync(
      path.join(REPO_ROOT, "tests/fixtures/widgets/keyed-count.js"),
      path.join(pageFilesDir, "widgets/lf-count.js"),
    );
    const served = await serve(
      leafPage(
        "Count",
        '<lf-count id="count"></lf-count><h1 id="t">Count</h1>' +
          '<button id="out">Elsewhere</button>',
      ),
      { pageFilesDir },
    );
    await openPage(page, served.url);
    const raise = page.locator("#count button");
    await page.locator("main").evaluate((main) => {
      let atEdge = 0;
      new MutationObserver((records) => {
        for (const { previousSibling, nextSibling } of records) {
          const before = main.firstElementChild!;
          const after = main.lastElementChild!;
          if (
            !previousSibling ||
            !nextSibling ||
            previousSibling.compareDocumentPosition(before) & 4 ||
            nextSibling.compareDocumentPosition(after) & 2
          )
            atEdge++;
        }
        Object.assign(window, { atEdge });
      }).observe(main, { childList: true });
      Object.assign(window, { atEdge });
    });

    await raise.focus();
    await page.keyboard.press("+");
    await expect(raise).toHaveText("Raise 1");
    await page.locator("#out").focus();
    await page.keyboard.press("+");
    await raise.focus();
    await page.keyboard.press("+");
    await expect(raise).toHaveText("Raise 2");
    expect(await page.evaluate(() => (window as { atEdge?: number }).atEdge)).toBe(0);
  },
);
