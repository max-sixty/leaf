/** A playground whose controls Leaf lays out. */
import { dispatchTouch, openDevtools, undo } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  dwelt,
  openPage,
  PREVIEW,
  roundTrip,
  scrollSettled,
  sending,
  tabOnto,
} from "../../harness/waits.ts";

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

const PICTURES = ".lf-playground-picture";

/** A setting whose options carry words, and the script and markup that draw it. */
const lookPage = (preview: string, script = "", head = "") =>
  leafPage(
    "Look",
    `<h1>Look</h1><style>${head}</style>
<lf-playground id="look" label="Which look?" controls="top"><form>
<fieldset><legend>Tone</legend>${["calm", "loud", "plain"]
      .map(
        (tone, at) =>
          `<label id="${tone}"><input type="radio" name="tone" value="${tone}" ${at ? "" : "checked"}>${tone} <small>${tone} means this</small></label>`,
      )
      .join("")}</fieldset>
<label>Size <input type="range" name="size" min="10" max="40" value="20"></label>
<button>Use it</button></form>${preview}</lf-playground>
<div style="block-size: 200vh"></div>
<script>
  const form = document.querySelector("#look form"), { tone, size } = form.elements;
  ${script}
</script>`,
  );

const GOLD =
  '#look[data-lf-playground-field-tone="loud"] #said { background: gold } #look[data-lf-playground-field-tone="plain"] #said { font-weight: 900 }';

// The script works one field out from another.
const DRAWS = `
  const said = document.querySelector("#said");
  const draw = () => {
    const words = tone.value + " at " + size.value;
    if (said.textContent !== words) said.textContent = words;
  };
  form.addEventListener("input", ({ target }) => {
    if (target.name === "tone") size.value = { calm: 10, loud: 30, plain: 40 }[tone.value];
    draw();
  });
  draw();`;

test("aiming at an option pictures every option, and leaves the page as it was", async ({
  page,
  serve,
}) => {
  const served = await serve(
    lookPage('<p id="said"></p><p id="beside">Words beside it</p>', DRAWS, GOLD),
  );
  await page.clock.install();
  await openPage(page, served.url);
  const size = page.getByLabel("Size");
  await size.focus();
  await sending(page, "the size", async () => {
    await page.keyboard.press("ArrowRight");
    await page.clock.runFor(2000);
  });
  await page.evaluate(() => scrollTo({ top: 40, behavior: "instant" }));
  await scrollSettled(page);
  const standing = () =>
    page.evaluate(() => {
      const look = document.querySelector("#look")!;
      return {
        fields: look
          .getAttributeNames()
          .filter((name) => name.startsWith("data-lf-playground-field"))
          .map((name) => [name, look.getAttribute(name)]),
        form: [...new FormData(look.querySelector("form")!)],
        focus: document.activeElement!.getAttribute("name"),
        scroll: scrollY,
        said: document.querySelector("#said")!.textContent,
      };
    });
  const before = await standing();
  expect(before.said).toBe("calm at 21");
  expect(before.focus).toBe("size");
  expect(before.scroll).toBeGreaterThan(0);
  const recorded = await served.readEvents();
  expect(JSON.stringify(recorded)).toContain('"size":21');

  const pictures = page.locator(PICTURES);
  const pointed = page.locator(".lf-playground-outcome[data-lf-pointed]");
  const loud = page.locator("#loud");
  const away = () => page.locator("h1").hover();
  await loud.hover();
  await dwelt(page);
  await expect(pictures).toHaveCount(3);
  await expect(pointed).toContainText("loud means this");
  const shots = [];
  for (const picture of await pictures.all())
    shots.push((await picture.screenshot()).toString("base64"));
  expect(new Set(shots).size).toBe(3);
  await page.locator("#plain").hover();
  await expect(pointed).toContainText("plain means this");
  expect(await standing()).toEqual(before);

  await page.keyboard.press("Escape");
  await expect(pictures).toHaveCount(0);
  await away();
  await loud.hover();
  await dwelt(page);
  await expect(pictures).toHaveCount(3);
  await away();
  await dwelt(page);
  await expect(pictures).toHaveCount(0);

  expect(await standing()).toEqual(before);
  await page.clock.runFor(5000);
  await roundTrip(page);
  expect(await served.readEvents()).toEqual(recorded);

  // Tab reaches an option as the pointer does, and Escape leaves the reader on it.
  const calm = page.getByRole("radio", { name: "calm" });
  await tabOnto(calm);
  await expect(pictures).toHaveCount(3);
  await expect(pointed).toContainText("calm means this");
  await page.keyboard.press("Escape");
  await expect(pictures).toHaveCount(0);
  await expect(calm).toBeFocused();
});

// Words the reader selected in the preview would go as its script draws it again.
test("words selected in the preview stay selected as the reader aims at an option", async ({
  page,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  await page.clock.install();
  await openPage(page, served.url);
  await page.locator("#said").dblclick({ position: { x: 8, y: 8 } });
  await page.locator("#loud").hover();
  await dwelt(page);
  await expect(page.locator(PREVIEW)).toHaveText("loud means this");
  await expect(page.locator(PICTURES)).toHaveCount(0);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("calm");
});

const WORDS_CASES = {
  "that runs a whole Leaf page": lookPage(
    '<lf-sample id="page" label="A page"><template data-sample id="inner"><h1>A page</h1></template></lf-sample>',
    "",
    '#look[data-lf-playground-field-tone="loud"] { background: gold }',
  ),
  "that looks the same with each option": lookPage("<p>The same</p>"),
  "that a script draws later": lookPage(
    '<p id="said">Not yet</p>',
    `form.addEventListener("input", () => setTimeout(() => {
      const said = document.querySelector("#said"), next = tone.value;
      if (said.textContent !== next) said.textContent = next;
    }, 50));`,
  ),
  "too big to draw quickly": lookPage(
    `<div id="said">${"<i>word</i> ".repeat(501)}</div>`,
    "",
    GOLD,
  ),
};
for (const [name, source] of Object.entries(WORDS_CASES))
  test(`the option's words show for a preview ${name}`, async ({ page, serve }) => {
    const served = await serve(source);
    await page.clock.install();
    await openPage(page, served.url);
    await page.locator("#loud").hover();
    await dwelt(page);
    await expect(page.locator(PREVIEW)).toHaveText("loud means this");
    await expect(page.locator(PICTURES)).toHaveCount(0);
  });

test("a finger on an option sets it, under words that stand on the page", async ({
  browser,
  serve,
}) => {
  const served = await serve(lookPage('<p id="said"></p>', DRAWS, GOLD));
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  await page.clock.install();
  await openPage(page, served.url);
  await expect(page.getByText("loud means this")).toBeVisible();
  await page.locator("#loud").tap();
  await dwelt(page);
  await expect(page.locator("#said")).toHaveText("loud at 30");
  await expect(page.locator(PICTURES)).toHaveCount(0);
});
