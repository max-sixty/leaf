/** A playground whose controls Leaf lays out. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

// iOS Safari zooms the page onto a field set under 16px as it takes focus, and leaves it
// zoomed. With a mouse, a field is the same size in a label and beside one.
test("fields share one size, large enough to type in with a finger", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Fields",
      `<h1>Fields</h1><lf-playground id="fields" label="What now?" controls="top">
<form><label>Title <input name="title" value="Deployed"></label>
<label>Releases <input type="number" name="n" value="2"></label>
<label for="note">Note</label><textarea id="note" name="note">Rolled back</textarea>
<button type="submit">Send</button></form><p>The preview.</p></lf-playground>`,
    ),
  );
  for (const hasTouch of [true, false]) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch,
    });
    const page = await context.newPage();
    await openPage(page, served.url);
    const sizes = await page
      .locator("#fields :is(input, textarea)")
      .evaluateAll((fields) =>
        fields.map((field) => parseFloat(getComputedStyle(field).fontSize)),
      );
    expect(sizes).toHaveLength(3);
    expect(new Set(sizes).size).toBe(1);
    if (hasTouch) expect(sizes[0]).toBeGreaterThanOrEqual(16);
  }
});

// An agent answers a press in the page, and on a phone everything else after the buttons is
// under the settings or a window further down.
test("on a phone, words after the button stay in view with it", async ({
  browser,
  serve,
}) => {
  const rows = Array.from(
    { length: 12 },
    (_, n) => `<label>Setting ${n} <input name="s${n}" value="${n}"></label>`,
  ).join("");
  const served = await serve(
    leafPage(
      "Settings",
      `<h1>Settings</h1><lf-playground id="many" label="Which settings?" controls="rail">
<form>${rows}<footer><button>Save</button><button type="reset">Reset</button>
<p id="came-of-it">${"Saved to settings.json. ".repeat(40)}</p></footer></form>
<p>The preview.</p></lf-playground>`,
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);
  await expect(page.getByRole("button", { name: "Save" })).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#came-of-it")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#many input").first()).toBeInViewport({ ratio: 1 });
});
