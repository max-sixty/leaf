/** A widget with keys of its own leaves the page around it alone as the user comes and
 *  goes, once they have been in it: Firefox restyles the whole of a page's first element
 *  when a node, even an empty one, is put in before it. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage } from "../../harness/waits.ts";

test(
  "a widget's keys work while the user is in it, and write nothing beside it",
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
    await raise.focus();
    await page.locator("#out").focus();
    await page.locator("main").evaluate((main) => {
      const written: string[] = [];
      new MutationObserver((records) => {
        for (const { addedNodes, removedNodes } of records)
          written.push(
            ...[...addedNodes, ...removedNodes].map((node) => node.nodeName),
          );
      }).observe(main, { childList: true });
      Object.assign(window, { written });
    });

    await raise.focus();
    await page.keyboard.press("+");
    await expect(raise).toHaveText("Raise 1");
    await page.locator("#out").focus();
    await page.keyboard.press("+");
    await raise.focus();
    await page.keyboard.press("+");
    await expect(raise).toHaveText("Raise 2");
    expect(
      await page.evaluate(() => (window as { written?: string[] }).written),
    ).toEqual([]);
  },
);
