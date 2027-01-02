/** Where a live sample's Reset, Expand and status show: over its frame while a pointer
 *  that hovers is on it, the keyboard is on them or Go-to stands, and above it under a
 *  finger. */
import type { Locator } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, openTouchPage } from "../../harness/waits.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import {
  childOf,
  pressSampleControl,
  sampleControl,
  sampleReady,
} from "../sample-reading-helpers.ts";
import { CHIPS } from "../navigation/helpers.ts";

const PRACTICE = leafPage(
  "Sample controls",
  `<h1>Sample controls</h1>
<p><button id="before" type="button">Before the sample</button></p>
<lf-sample id="practice" label="Practice page">
  <template id="practice-source" data-sample>
    <p><button id="child-button" type="button">Practice</button></p>
    <div style="height: 300px"></div>
  </template>
</lf-sample>
<p><button id="after" type="button">After the sample</button></p>`,
);

const actionsOf = (sample: Locator) => sample.locator(".lf-sample-actions");
const box = async (target: Locator) => (await target.boundingBox())!;

test(
  "Reset and Expand show over a sample while it is pointed at, the keyboard is on them or Go-to stands, and move nothing",
  { tag: ["@firefox", "@webkit"] },
  async ({ browserName, page, serve }) => {
    const served = await serve(PRACTICE);
    await openPage(page, served.url);
    const sample = page.locator("#practice");
    await sampleReady(sample);
    const frame = sample.locator("iframe");
    const actions = actionsOf(sample);
    const shown = () => expect(actions).toHaveCSS("opacity", "1");
    const hidden = () => expect(actions).toHaveCSS("opacity", "0");
    const places = async () => [await box(frame), await box(page.locator("#after"))];
    const atRest = await places();
    const stood = async () => expect(await places()).toEqual(atRest);

    await test.step("at rest the sample starts at its frame, and a press reaches its page", async () => {
      await hidden();
      expect((await box(sample)).y).toBe(atRest[0]!.y);
      const { x, y, width, height } = await box(sampleControl(sample, "Expand"));
      const takesPress = await sample.evaluate(
        (_, [left, top]) => document.elementFromPoint(left, top)?.localName,
        [x + width / 2, y + height / 2] as const,
      );
      expect(takesPress).toBe("iframe");
    });

    await test.step("pointing at the frame's middle shows them, and leaving hides them", async () => {
      await frame.hover();
      await shown();
      await stood();
      await page.locator("#before").hover();
      await hidden();
      await stood();
    });

    await test.step("a pressed Reset keeps nothing over the sample once the pointer leaves", async () => {
      await pressSampleControl(sample, "Reset");
      await expect(sampleControl(sample, "Reset")).toBeEnabled();
      await sampleReady(sample);
      await shown();
      await page.locator("#after").hover();
      await hidden();
      await stood();
    });

    await test.step("Go-to shows them, and the letter on Reset presses it", async () => {
      // A key would show a ring on the Reset just pressed, which shows them too.
      await page.locator("#before").click();
      await hidden();
      await page.keyboard.press("g");
      await shown();
      await stood();
      const reset = await box(sampleControl(sample, "Reset"));
      const letters = page.locator(CHIPS);
      const codeOnReset = () =>
        letters.evaluateAll((chips, { x, y, width, height }) => {
          const on = chips.find((chip) => {
            const at = chip.getBoundingClientRect();
            return (
              at.left < x + width &&
              at.right > x &&
              at.top < y + height &&
              at.bottom > y
            );
          });
          return on?.getAttribute("data-lf-hint-code") ?? null;
        }, reset);
      await expect.poll(codeOnReset).not.toBeNull();
      const before = await childOf(sample);
      await before.evaluate(() => Object.assign(window, { drawnBefore: true }));
      for (const key of (await codeOnReset())!) await page.keyboard.press(key);
      await expect
        .poll(async () =>
          (await childOf(sample)).evaluate(() => "drawnBefore" in window),
        )
        .toBe(false);
      await sampleReady(sample);
    });

    // WebKit's Tab skips buttons unless the system's keyboard setting asks for them.
    if (browserName === "webkit") return;
    await test.step("Tab reaches each, and shows them until it goes on into the sample", async () => {
      await page.locator("#before").click();
      await page.keyboard.press("Tab");
      await expect(sampleControl(sample, "Reset")).toBeFocused();
      await shown();
      await stood();
      await page.keyboard.press("Tab");
      await expect(sampleControl(sample, "Expand")).toBeFocused();
      await shown();
      await page.keyboard.press("Tab");
      await hidden();
      await page.keyboard.press("Shift+Tab");
      await shown();
    });

    await test.step("Full view keeps them in a line above the frame, pointed at or not", async () => {
      await page.keyboard.press("Enter");
      const collapse = sampleControl(sample, "Collapse");
      await expect(collapse).toBeFocused();
      const line = await box(collapse);
      expect(line.y + line.height).toBeLessThanOrEqual((await box(frame)).y);
      await (await childOf(sample)).locator("#child-button").click();
      await shown();
    });
  },
);

test("a sample that failed says so without pointing, and Reset still shows beside it", async ({
  page,
  serve,
}) => {
  const served = await serve(PRACTICE);
  await page.route("**/api/samples", (route) => route.abort());
  await openPage(page, served.url);
  const sample = page.locator("#practice");
  await expect(sample).toHaveAttribute("data-lf-load-state", "failed");
  const failure = sample.locator(".lf-sample-failure > summary");
  await expect(failure).toBeInViewport({ ratio: 1 });
  await expect(actionsOf(sample)).toHaveCSS("opacity", "0");
  await failure.click();
  await expect(sample.locator(".lf-sample-failure")).toHaveAttribute("open", "");
  await expect(actionsOf(sample)).toHaveCSS("opacity", "1");
  const words = await box(failure);
  expect(words.x + words.width).toBeLessThanOrEqual((await box(actionsOf(sample))).x);

  await page.unroute("**/api/samples");
  await sampleControl(sample, "Reset").click();
  await sampleReady(sample);
  await expect(sample.locator(".lf-sample-status")).toHaveText("");
  await consumeBrowserErrors(page, { chromiumOnly: true, text: "net::ERR_FAILED" });
});

test("under a finger the controls stand above the frame, always in view", async ({
  browser,
  serve,
}) => {
  const served = await serve(PRACTICE);
  const page = await openTouchPage(browser, served.url, { isMobile: true });
  const sample = page.locator("#practice");
  await sampleReady(sample);
  await expect(actionsOf(sample)).toHaveCSS("opacity", "1");
  for (const name of ["Reset", "Expand"]) {
    const control = await box(sampleControl(sample, name));
    expect(control.y + control.height).toBeLessThanOrEqual(
      (await box(sample.locator("iframe"))).y,
    );
  }
  await sampleControl(sample, "Expand").tap();
  await expect(sampleControl(sample, "Collapse")).toBeInViewport();
  await page.close();
});
