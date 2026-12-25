/** A playground whose controls Leaf lays out. */
import { dispatchTouch, openDevtools } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, scrollSettled } from "../../harness/waits.ts";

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

// Chrome on Android moves a slider as a finger lands on it, and leaves it there when the
// finger goes on to scroll the page.
test("a scroll that begins on a slider leaves its setting alone, and a drag sets it", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Budget",
      `<h1>Budget</h1><lf-playground id="alerts" label="Which budget?" controls="top">
<form><label>Budget <input type="range" name="budget" min="0" max="30" value="10"></label>
<button type="submit">Apply</button></form><p>The preview.</p></lf-playground>
<div style="block-size: 200vh"></div>`,
    ),
  );
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await openPage(page, served.url);
  const cdp = await openDevtools(page);
  const slider = page.getByRole("slider", { name: "Budget" });
  const playground = page.locator("#alerts");
  // From `from` along the slider, as a share of its width, a finger moves by `by`.
  const swipe = async (from: number, by: readonly [number, number]) => {
    const { x, y, width, height } = (await slider.boundingBox())!;
    const at = [x + width * from, y + height / 2] as const;
    await dispatchTouch(cdp, "touchStart", [at]);
    for (let step = 1; step <= 10; step++)
      await dispatchTouch(cdp, "touchMove", [
        [at[0] + (by[0] * step) / 10, at[1] + (by[1] * step) / 10],
      ]);
    await dispatchTouch(cdp, "touchEnd", []);
    await scrollSettled(page);
  };
  const holds = async (budget: string) => {
    await expect(slider).toHaveValue(budget);
    await expect(playground).toHaveAttribute("data-lf-playground-field-budget", budget);
  };

  await swipe(0.9, [0, -60]);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await holds("10");

  await swipe(1 / 3, [80, 0]);
  const dragged = await slider.inputValue();
  expect(Number(dragged)).toBeGreaterThan(10);
  await holds(dragged);
  await swipe(0.05, [0, -60]);
  await holds(dragged);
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
<p id="came-of-it">Saved to settings.json.</p><p>${"Still open. ".repeat(80)}</p></footer></form>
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
