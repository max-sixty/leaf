/** Whether each kind of passage the shipped pages hold can be quoted: a drag across it
 *  offers a Comment whose quote finds the same words again. */
import type * as RenderAnchors from "../../in_page/render_anchors.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { execLeaf } from "../harness/serve.ts";
import { openPage, rendered, waitUntilReady } from "../harness/waits.ts";

test.use({ watchShifts: false });

const renderAnchors = inPage<typeof RenderAnchors>("tests/in_page/render_anchors.js");

// Between them, these pages hold every shape of passage Leaf's pages use.
for (const source of [
  "feature-gallery",
  "pr-walkthrough",
  "ship-review",
  "review-parts",
]) {
  test(`every kind of passage in ${source} can be quoted`, async ({
    isolatedSession: { env },
    page,
    serve,
  }) => {
    const served = await serve.authored(source);
    await openPage(page, served.url);
    // The user reaches what a disclosure or a tab holds, so the sweep does too.
    await page.evaluate(() => {
      const own = (el: Element) => !el.closest(".lf-ui");
      for (const el of document.querySelectorAll("details"))
        if (own(el)) el.toggleAttribute("open", true);
      for (const el of document.querySelectorAll("[hidden]"))
        if (own(el)) el.removeAttribute("hidden");
    });
    // A chart a shut tab held draws once it has a box, replacing the source the sweep
    // would otherwise read.
    await rendered(page);
    await waitUntilReady(page);
    const { attempted, missed, skipped, astray, nonexact } = await renderAnchors.call(
      "dragEachJoin",
      page,
    );
    await page.close();

    expect(attempted).toBeGreaterThan(0);
    expect(missed, "quoted words the page can't find").toEqual([]);
    expect(skipped, "selections that offered no Comment").toEqual([]);
    expect(astray, "marks painted outside what was selected").toEqual([]);

    // Where the browser found no exact passage, the server's own reading of the file
    // must not find one either.
    for (const { quote, element } of nonexact) {
      expect(quote).toBeTruthy();
      const { stdout } = await execLeaf(
        [
          "thread",
          "create",
          served.pageDir,
          "--title",
          "Quoted",
          "--text",
          "Quoted.",
          `--quote=${quote}`,
          ...(element ? [`--element=${element}`] : []),
        ],
        env,
      );
      // Words found nowhere are noted, and words found more than once refused.
      const { error, findings = [] } = JSON.parse(stdout) as {
        error?: string;
        findings?: { code: string }[];
      };
      if (error !== undefined) expect(error).toContain("times on the page");
      else
        expect(
          findings.map(({ code }) => code),
          String(quote),
        ).toContain("unplaced-quote");
    }
  });
}
