/** Live samples: inline interactive samples sharing parent state and undo,
 *  playground focus rings around sample frames, and annotation modes over live samples. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import {
  openPage,
  panelMenu,
  panelSettled,
  panelView,
  rendered,
  scrollSettled,
  sending,
  undo,
} from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";

test.use({ watchShifts: false });

const REPLY_SAMPLE = `<lf-sample id="reply-practice" label="Practice in a reply">
  <template id="reply-practice-source" data-sample>
    <h1 id="reply-child-heading">Practice from a reply</h1>
    <lf-group id="reply-child-ask" label="Which approach?"><h2 id="reply-child-ask-h">Which approach?</h2>
      <lf-options id="reply-child-options">
        <lf-option id="reply-child-a">First approach</lf-option>
        <lf-option id="reply-child-b">Second approach</lf-option>
      </lf-options>
    </lf-group>
  </template>
</lf-sample>`;

async function openCaptureArea(page: Page): Promise<void> {
  const menu = await panelMenu(page);
  await menu.locator('.lf-fp-item[data-lf-row="group:annotate"]').click();
  await panelSettled(page, true, "group");
  await page
    .locator(panelView("group"))
    .locator('.lf-fp-item[data-lf-row="command:capture.area.open"]')
    .click();
  const surface = page.getByRole("region", { name: "Capture area", exact: true });
  await expect(surface).toBeVisible();
  await expect(surface.locator(".lf-region-selection")).toBeHidden();
  await panelSettled(page, false);
}

test("inline interactive sample choices use parent state and undo while quoted siblings stay inert", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Inline samples",
      `
      <h1>Delivery</h1>
      <lf-sample id="working" interactive label="Working choices">
        <lf-options id="delivery">
          <lf-option id="standard">Standard</lf-option>
          <lf-option id="express">Express</lf-option>
        </lf-options>
      </lf-sample>
      <lf-sample id="quoted" label="Quoted choices">
        <lf-options id="quoted-delivery">
          <lf-option id="quoted-standard">Standard</lf-option>
        </lf-options>
      </lf-sample>
    `,
    ),
  );
  await openPage(page, served.url);

  const sample = page.locator("#working");
  const labelOf = (selector: string) =>
    page.locator(selector).evaluate((el) => getComputedStyle(el, "::before").content);
  expect(await labelOf("#working")).toBe('"sample"');
  expect(await labelOf("#quoted")).toBe('"quoted"');
  await expect(sample.locator("iframe")).toHaveCount(0);
  await expect(page.locator("#quoted").getByRole("checkbox")).toHaveCount(0);

  const choice = sample.locator("#express").getByRole("checkbox");
  await sending(page, "inline choice", () => choice.click());
  await expect(choice).toHaveAttribute("aria-checked", "true");
  const events = await served.readEvents();
  expect(
    events.some((event) => event.kind === "action" && event["widget"] === "delivery"),
  ).toBe(true);

  await undo(page);
  await expect(choice).toHaveAttribute("aria-checked", "false");
});

test("clicking a playground control drops the sample frame ring and a key restores it", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Ring playground",
      `
<h1>Ring playground</h1>
<lf-group id="ring-ask" label="Which ring?">
<h2 id="ring-ask-h">Which ring?</h2>
<lf-playground id="ring-playground" controls="top">
  <form>
    <fieldset id="ring"><legend>Ring</legend>
      <label><input type="radio" name="ring" value="thin" checked> Thin</label>
      <label><input type="radio" name="ring" value="thick"> Thick</label>
    </fieldset>
  <button>Use these settings</button></form>
  <lf-sample id="ring-sample" label="ring sample">
    <template id="ring-page" data-sample>
      <button id="child-button" type="button">The current location</button>
    </template>
  </lf-sample>
  <lf-playground-output>Use the <output for="ring"></output> ring.</lf-playground-output>
</lf-playground>
</lf-group>
`,
    ),
  );
  await openPage(page, served.url);

  const frame = page.locator("#ring-sample iframe");
  const childButton = page.frameLocator("#ring-sample iframe").locator("#child-button");
  await childButton.focus();
  await page.keyboard.press("Shift");
  if (browserName === "chromium") {
    await expect(frame).toHaveCSS("outline-style", "solid");
  }
  await page.getByRole("radio", { name: "Thick", exact: true }).click();
  await expect(childButton).toBeFocused();
  await expect(frame).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Shift");
  if (browserName === "chromium") {
    await expect(frame).toHaveCSS("outline-style", "solid");
  }
});

test("page-marking modes intercept presses over a live sample while keeping wheel scrolling", async ({
  browserName,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Live sample",
      `<h1>Using</h1>${REPLY_SAMPLE}${"<p>Words after the sample.</p>".repeat(60)}`,
    ),
  );
  await openPage(page, served.url);

  const child = page.frameLocator("lf-sample iframe");
  await expect(child.locator("body")).toHaveAttribute("data-lf-presented", "1");
  const pick = child.locator("#reply-child-a");
  const checkbox = pick.getByRole("checkbox");
  const box = page.locator(".lf-anchored-comment-box-draft");

  const overPick = async () => {
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await rendered(page);
    const at = await pick.boundingBox();
    if (!at) throw new Error("missing sample option bounding box");
    const x = Math.round(at.x + at.width / 2);
    const y = Math.round(at.y + at.height / 2);
    await page.mouse.move(x, y);
    return [x, y] as const;
  };

  const modes: readonly [string, () => Promise<void>][] = [
    ["draw", () => page.keyboard.press("w")],
    ["design", () => page.keyboard.press("l")],
    ["select", () => page.keyboard.press("s")],
    ["area", () => openCaptureArea(page)],
  ];

  for (const [, enter] of modes) {
    await page.locator("body").focus();
    await enter();
    await overPick();
    await page.mouse.wheel(0, 200);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await scrollSettled(page);
    const [x, y] = await overPick();
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 20, { steps: 4 });
    await page.mouse.up();
    await expect(box).toBeVisible();
    await expect(checkbox).toHaveAttribute("aria-checked", "false");
    for (let i = 0; i < 3; i += 1) {
      await page.keyboard.press("Escape");
    }
    await expect(box).toBeHidden();
  }

  // Page search marks nothing by press, so clicking inside the sample checks the option.
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Search page text" })).toBeFocused();
  await overPick();
  await page.mouse.down();
  await page.mouse.up();
  await expect(checkbox).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  if (browserName === "firefox") {
    await consumeBrowserErrors(page, "scroll-linked positioning effect");
  }
});
