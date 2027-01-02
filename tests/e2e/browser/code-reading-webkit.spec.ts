/** On a touch phone in WebKit, a listing's Copy stands in view before any tap and
 *  copies only on a tap to the button itself. */
import type * as CopyOutcomes from "../../in_page/copy_outcomes.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { allowClipboard, openPage, pressVisible, rendered } from "../harness/waits.ts";

test.use({
  browserName: "webkit",
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

test.skip(
  () => test.info().project.name !== "browser",
  "runs once in WebKit under the browser tier",
);

const copyOutcomes = inPage<typeof CopyOutcomes>("tests/in_page/copy_outcomes.js");

test("a finger copies a listing in one tap on WebKit mobile", async ({
  page,
  serve,
}) => {
  const text = "x".repeat(200);
  const served = await serve(
    leafPage(
      "Listings",
      `<h1 id="t">Listings</h1>
<lf-code id="code"><pre>${text}</pre></lf-code>
<p id="after-code">${"After the code. ".repeat(6)}</p>
<lf-text-document id="document" label="notes.txt"><pre>${text}</pre></lf-text-document>
<p id="after-document">${"After the document. ".repeat(6)}</p>`,
    ),
  );
  await allowClipboard(page.context());
  await openPage(page, served.url);

  for (const [listing, line] of [
    ["code", ".lf-code-line"],
    ["document", ".lf-text-document-run > *"],
  ] as const) {
    const copy = page.locator(`#${listing}`).getByRole("button", {
      name: "Copy code",
    });
    await expect(copy.locator("xpath=..")).toHaveCSS("opacity", "1");
    const mark = await copy.boundingBox();
    const last = await page.locator(`#${listing} ${line}`).last().boundingBox();
    const after = await page.locator(`#after-${listing}`).boundingBox();
    expect(mark).not.toBeNull();
    expect(last).not.toBeNull();
    expect(after).not.toBeNull();

    await copyOutcomes.call("hear", copy);
    for (const y of [last!.y + last!.height - 1, after!.y + 1]) {
      await page.touchscreen.tap(mark!.x + mark!.width / 2, y);
      await rendered(page);
    }
    await pressVisible(page, copy, { touch: true });
    await copyOutcomes.waitFor("count", page);
    expect(await copyOutcomes.call("count", page)).toBe(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  }
});
