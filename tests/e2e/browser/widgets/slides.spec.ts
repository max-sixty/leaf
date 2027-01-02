/** What a speaker relies on in `<lf-slides>`: their slide stays through a revision, links
 *  open the slide they name, typed words never turn a slide, full screen shows the slide
 *  alone, and the handout prints one slide to a page. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { reviseSource, selectWords } from "../../harness/actions.ts";
import { consumeBrowserErrors } from "../../harness/watches.ts";
import { openPage, sending } from "../../harness/waits.ts";

const slide = (id: string, words: string) =>
  `<section id="${id}"><h2 id="${id}-h">${words}</h2><aside>Say ${words}.</aside></section>`;
const WHY = slide("why", "Mondays are late");
const HOW = slide("how", "One more person");
const ASK = slide("ask", "Open at seven");
const talk = (...slides: string[]) =>
  leafPage("Talk", `<lf-slides id="talk" autofocus>${slides.join("")}</lf-slides>`);
const SHOWN = "lf-slides > section:not([hidden], [inert])";

test("the speaker's slide, keys and links hold through comments and revisions", async ({
  page,
  serve,
}) => {
  const served = await serve(talk(WHY, HOW, ASK), { packages: ["slides"] });
  await openPage(page, served.baseUrl);
  const shown = page.locator(SHOWN);
  await expect(shown).toHaveId("why");
  await page.keyboard.press("ArrowRight");
  await expect(shown).toHaveId("how");

  await test.step("words typed in a comment turn no slide", async () => {
    await selectWords(page, "#how-h");
    await page.keyboard.press("c");
    await page.keyboard.type("Name them here");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Space");
    await expect(shown).toHaveId("how");
    await sending(page, "the comment", () => page.keyboard.press("Enter"));
  });

  await test.step("a reorder keeps the slide, and a cut goes on to the next", async () => {
    await reviseSource(served, talk(HOW, WHY, ASK));
    await expect(shown).toHaveId("how");
    await expect(page.getByRole("status").filter({ hasText: "1 of 3" })).toBeVisible();
    await reviseSource(served, talk(WHY, ASK));
    await expect(shown).toHaveId("why");
  });

  await test.step("a link opens the slide it names", async () => {
    await page.evaluate(() => {
      location.hash = "ask-h";
    });
    await expect(shown).toHaveId("ask");
    // The address moves the slide with no press the harness sees.
    await consumeBrowserErrors(page, { code: "moved-without-input" });
    await page.reload();
    await expect(shown).toHaveId("ask");
  });
});

test("full screen shows the slide alone, without comment marks", async ({
  page,
  serve,
  browserName,
}) => {
  const served = await serve(talk(WHY, HOW, ASK), { packages: ["slides"] });
  await openPage(page, served.baseUrl);
  const present = page.getByRole("button", { name: "Present" });
  await present.click();
  const shown = page.locator(SHOWN);
  await expect(present).toBeHidden();
  const clear = await shown.screenshot();
  await page.evaluate(() => document.exitFullscreen());

  await selectWords(page, "#why-h");
  await page.keyboard.press("c");
  await page.keyboard.type("Which ones?");
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  await page.keyboard.press("Escape");
  await present.click();
  await expect(present).toBeHidden();
  await expect(shown.locator("aside")).toBeHidden();
  expect(await shown.screenshot()).toEqual(clear);

  await page.keyboard.type("c");
  await page.keyboard.press("PageDown");
  await expect(shown).toHaveId("how");
  await page.keyboard.press("Space");
  await expect(shown).toHaveId("ask");
  // The user's own press moves the slide from the page to the whole screen, which only
  // Chromium reports as a shift.
  if (browserName === "chromium")
    await consumeBrowserErrors(page, { code: "moved-without-input" });
});

const CHART = `<section id="days"><h2>By day</h2><lf-chart id="chart" data-height="300">
<script type="text/plain">({ariaLabel: "Late by day", marks: [Plot.barY([["Mon", 3]])]})</script>
</lf-chart></section>`;

test("the handout prints one slide to a page, charts included", async ({
  page,
  serve,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "only Chromium prints to PDF");
  const served = await serve(talk(WHY, HOW, CHART), { packages: ["slides"] });
  await openPage(page, served.baseUrl);
  // The user has not been to the chart's slide, which a chart needs a box on to draw.
  await expect(page.locator("#days")).toHaveAttribute("hidden");
  await expect(page.locator("#chart svg rect").first()).toBeAttached();
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(3);
  expect(new Set(pdf.match(/\/MediaBox\s*\[[^\]]*\]/g))).toEqual(
    new Set(["/MediaBox [0 0 960 540]"]),
  );
});
