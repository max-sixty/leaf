/** Comments by touch on an iPhone: the comment box clear of the selected line, and a
 *  Design tap beside a link. Emulated WebKit shows no native long-press menu. */
import { devices } from "playwright/test";
import { selectionField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered } from "../../harness/waits.ts";
import { boxOf, rep } from "../widgets/helpers.ts";
import { COMMENT_BAR, COMMENT_FIELD, expectDesignMode } from "./helpers.ts";

test.use({ ...devices["iPhone 15"], browserName: "webkit", watchShifts: false });
test.skip(
  () => test.info().project.name !== "browser",
  "iPhone WebKit tests run once under browser project",
);

test("a tap beside a link in Design mode stays on the page", async ({
  page,
  serve,
}) => {
  // Safari gives a tap just beside a link the link's click, though the press itself lands
  // on the paragraph.
  const served = await serve(
    leafPage(
      "Copies",
      '<h1>Copies</h1><p id="copies">Each page here is ' +
        '<a id="own" href="#end">your own copy</a> to change.</p>' +
        '<div style="height: 1800px"></div><p id="end">The end.</p>',
    ),
  );
  await openPage(page, served.url);
  await page.keyboard.press("l");
  await expectDesignMode(page);
  const link = await boxOf(page.locator("#own"));
  await page.touchscreen.tap(link.x + link.width / 2, link.y - 2);
  await expect(page.locator(`${COMMENT_BAR}-draft`)).toBeVisible();
  expect(page.url()).not.toContain("#end");
  expect(await page.evaluate(() => scrollY)).toBeLessThan(100);
});

for (const edge of ["top", "bottom"]) {
  test(`a phone selection in a tall paragraph stays clear (${edge})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(
      leafPage(
        "Tall phone passage",
        '<div style="height: 100vh"></div><p id="passage">' +
          rep(90, (n) => `Sentence ${n} keeps its words readable.`, " ") +
          '</p><div style="height: 100vh"></div>',
      ),
    );
    await openPage(page, served.url);
    // The selected words, held through the focus the field takes from the selection.
    const quote = await page.locator("#passage").evaluateHandle((paragraph, at) => {
      const range = document.createRange();
      range.setStart(paragraph.firstChild!, 1500);
      range.setEnd(paragraph.firstChild!, 1525);
      const { top } = range.getBoundingClientRect();
      scrollTo(0, scrollY + top - (at === "top" ? 65 : innerHeight - 70));
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      return range.cloneRange();
    }, edge);
    const field = page.locator(COMMENT_FIELD);
    await expect(field).toBeHidden();
    await selectionField(page).tap();
    await expect(field).toBeFocused();
    await rendered(page);
    const words = await quote.evaluate((range) => {
      const { top, bottom } = range.getBoundingClientRect();
      return { top, bottom, window: innerHeight };
    });
    await quote.dispose();
    const { y, height } = await boxOf(page.locator(COMMENT_BAR));
    expect(y + height <= words.top || y >= words.bottom).toBe(true);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y + height).toBeLessThanOrEqual(words.window);
  });
}
