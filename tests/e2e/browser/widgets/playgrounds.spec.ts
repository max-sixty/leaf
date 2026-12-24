/** A playground whose controls Leaf lays out. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

// iOS Safari zooms the page onto a field set under 16px as it takes focus, and leaves it
// zoomed.
test("a finger's field is large enough to type in", async ({ browser, serve }) => {
  const served = await serve(
    leafPage(
      "Fields",
      `<h1>Fields</h1><lf-playground id="fields" label="What now?" controls="top">
<form><label>Title <input name="title" value="Deployed"></label>
<label>Releases <input type="number" name="n" value="2"></label>
<label>Note <textarea name="note">Rolled back</textarea></label>
<button type="submit">Send</button></form><p>The preview.</p></lf-playground>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  const sizes = await page
    .locator("#fields :is(input, textarea)")
    .evaluateAll((fields) =>
      fields.map((field) => parseFloat(getComputedStyle(field).fontSize)),
    );
  expect(sizes).toHaveLength(3);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16);
});
