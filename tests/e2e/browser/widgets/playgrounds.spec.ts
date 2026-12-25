/** A playground whose controls Leaf lays out. */
import { dispatchTouch, openDevtools, undo } from "../../harness/actions.ts";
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

test("the words the agent gets open from the buttons, and move nothing", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Radius",
      `<h1>Radius</h1><lf-playground id="radius" label="Which radius?" controls="top">
<form><label>Radius <input name="radius" value="4"></label>
<footer><button>Use it</button><button type="reset">Reset</button>
<output name="summary">Round it by <output for="radius"></output> px.</output></footer>
</form><p>The preview.</p></lf-playground>`,
    ),
  );
  await openPage(page, served.url);
  const bar = page.locator("#radius > form");
  const words = page.locator("#radius output[name=summary]");
  const more = bar.locator("footer > [popovertarget][aria-expanded]");
  await page.getByLabel("Radius", { exact: true }).fill("9");
  await expect(words).toBeHidden();
  const [bounds, button] = [await bar.boundingBox(), await more.boundingBox()];
  await more.click();
  await expect(words).toHaveText("Round it by 9 px.");
  await expect(words).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  expect([await bar.boundingBox(), await more.boundingBox()]).toEqual([bounds, button]);
  await page.keyboard.press("Escape");
  await expect(words).toBeHidden();
  await expect(more).toBeFocused();
  // Shut, they are sent whole.
  await page.getByRole("button", { name: "Use it" }).click();
  await expect
    .poll(async () =>
      (await served.readEvents()).findLast(({ verb }) => verb === "choose"),
    )
    .toMatchObject({ detail: { says: { summary: "Round it by 9 px." } } });
});

// With no reset button, a second press is a touch screen's only way back.
test("a preset gives back what it replaced, and is undone as soon as it is pressed", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Reminder",
      `<h1>Reminder</h1><lf-playground id="remind" label="When?" controls="top"><form>
<fieldset><legend>Presets</legend>
<button id="late" commandfor="remind" command="--set" value="days=1">Late</button>
<button id="early" commandfor="remind" command="--set" value="days=7">Early</button>
</fieldset><label>Days before <input type="number" name="days" value="2"></label>
<footer><button>Use it</button></footer></form><p>The preview.</p></lf-playground>`,
    ),
  );
  await openPage(page, served.url);
  const days = page.getByRole("spinbutton", { name: "Days before" });
  const late = page.getByRole("button", { name: "Late" });
  const early = page.getByRole("button", { name: "Early" });
  await days.fill("5");
  await late.click();
  await expect(days).toHaveValue("1");
  // What was typed just before the press stands.
  await undo(page);
  await expect(days).toHaveValue("5");

  await late.click();
  await early.dblclick();
  await expect(days).toHaveValue("7");
  await expect(early).toHaveAttribute("aria-pressed", "true");
  const at = await page.evaluate(() => performance.now());
  await page.waitForFunction((from) => performance.now() - from > 700, at);
  await early.click();
  await expect(days).toHaveValue("5");
  await expect(early).toHaveAttribute("aria-pressed", "false");
});
