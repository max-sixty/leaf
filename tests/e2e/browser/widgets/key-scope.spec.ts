/** A widget with keys of its own has nothing written beside it as the user comes and goes:
 *  Firefox restyles the whole of a parent's first or last element when any node goes in
 *  beside it, even an empty text node. */
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import { addTestWidgetPackage, leafPage } from "../../harness/serve.ts";
import { openPage, rendered } from "../../harness/waits.ts";

const WIDGET = '<lf-count id="count"></lf-count>';
for (const [place, body] of Object.entries({
  first: `${WIDGET}<h1>Count</h1><button id="out">Elsewhere</button>`,
  last: `<h1>Count</h1><button id="out">Elsewhere</button>${WIDGET}`,
}))
  test(
    `a widget ${place} in its parent has its keys while the user is in it, and nothing written beside it`,
    { tag: "@firefox" },
    async ({ isolatedSession, page, serve }) => {
      const pkg = path.join(isolatedSession.dir, "count");
      addTestWidgetPackage(pkg, "lf-count", {
        moduleFixture: "keyed-count.js",
        declaration: { content: "empty", example: WIDGET },
      });
      const served = await serve(leafPage("Count", body), { packages: [pkg] });
      await openPage(page, served.url);
      const raise = page.locator("#count button");
      await page.locator("main").evaluate((main) => {
        const written: string[] = [];
        new MutationObserver((records) => {
          for (const { addedNodes, removedNodes } of records)
            for (const node of [...addedNodes, ...removedNodes])
              written.push(node.nodeName);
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
      await rendered(page);
      expect(
        await page.evaluate(() => (window as { written?: string[] }).written),
      ).toEqual([]);
    },
  );
