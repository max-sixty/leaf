/** An element a page puts in full screen shows its own words, without the marks of the
 *  comments on them, and has them again back on the page. */
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { appendComment, selectWords } from "../harness/actions.ts";
import { drainBrowserErrors } from "../harness/watches.ts";
import { openPage, rendered, sending } from "../harness/waits.ts";

test(
  "an element in full screen drops its comments' marks",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Slide",
        `<div id="slide"><p id="words">Mondays are late</p>
<p id="cost"><code class="language-math">h x</code></p></div>
<button type="button" id="present">Present</button>
<script>document.body.addEventListener("click", ({ target }) => {
  if (target.id === "present") document.getElementById("slide").requestFullscreen();
});</script>`,
      ),
    );
    await appendComment(served, "Cost of what?", {
      anchor: { element: "cost", quote: "h x" },
    });
    await openPage(page, served.url);
    await selectWords(page, "#words");
    await page.keyboard.press("c");
    await page.keyboard.type("Which ones?");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
    await page.keyboard.press("Escape");
    const wash = () =>
      page
        .locator("#words")
        .evaluate(
          (words) => getComputedStyle(words, "::highlight(lf-mark)").backgroundColor,
        );
    const formula = () =>
      page
        .locator("#cost math")
        .evaluate((math) => getComputedStyle(math).backgroundColor);
    const clear = "rgba(0, 0, 0, 0)";
    await expect(page.locator("[data-lf-marked-words]#words")).toHaveCount(1);
    await expect.poll(wash).not.toBe(clear);
    await expect.poll(formula).not.toBe(clear);

    await page.locator("#present").click();
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement?.id))
      .toBe("slide");
    await expect.poll(wash).toBe(clear);
    expect(await formula()).toBe(clear);
    await page.evaluate(() => document.exitFullscreen());
    await expect.poll(wash).not.toBe(clear);
    // Full screen lifts the element out of the page, and what stood below it moves up.
    // Chromium reports the move, WebKit sometimes and Firefox never.
    await rendered(page);
    drainBrowserErrors(page, { code: "moved-without-input" });
  },
);
