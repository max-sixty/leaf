/** A word with no place to break, such as an address, stays inside a widget on a phone. */
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const ADDRESS =
  "https://ci.example.com/builds/8f974a0d6d2b41c5a2f0/settlement/ledger.parquet";

// Each widget holding the address, what a finger presses to show it, and the box it
// stays in.
const WIDGETS: ReadonlyArray<
  readonly [name: string, markup: string, press: string | null, box: string]
> = [
  [
    "a contents list",
    `<lf-toc id="contents" open></lf-toc><h2 id="long">${ADDRESS}</h2>`,
    null,
    "#contents",
  ],
  [
    "a side list's drawer",
    `<lf-tabs id="queue" list="side">
<lf-tab id="one" label="${ADDRESS}" group="${ADDRESS}" summary="${ADDRESS}"><p>One.</p></lf-tab>
<lf-tab id="two" label="Two"><p>Two.</p></lf-tab></lf-tabs>`,
    "#queue .lf-tabbar-toggle",
    "#queue > .lf-tabstrip",
  ],
  [
    "a deck's Summary",
    `<lf-deck id="deck"><lf-group id="ask" label="${ADDRESS}"><h3>${ADDRESS}</h3>
<lf-options id="pick"><lf-option id="yes">Yes</lf-option>
<lf-option id="no">No</lf-option></lf-options></lf-group></lf-deck>`,
    "#deck .lf-deck-summary",
    "#deck .lf-deck-end",
  ],
  [
    "a heading beside a tally",
    `<div id="row" style="display: flex"><h3>${ADDRESS}</h3>
<lf-tally id="left" for="deck"></lf-tally></div>`,
    null,
    "#row",
  ],
];

test("a word with no place to break stays in its widget", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Long words",
      "<h1>Long words</h1>" + WIDGETS.map(([, markup]) => markup).join(""),
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await openPage(page, served.url);

  for (const [name, , press, box] of WIDGETS) {
    await test.step(name, async () => {
      if (press) {
        await page.locator(press).tap();
      }
      const held = page.locator(box);
      await expect(held).toBeVisible();
      const past = await held.evaluate((el) => el.scrollWidth - el.clientWidth);
      await page.keyboard.press("Escape");
      expect(past).toBeLessThanOrEqual(0);
    });
  }

  const overflow = await page.evaluate(() => {
    const scroller = document.scrollingElement;
    if (!scroller) throw new Error("missing scrollingElement");
    return scroller.scrollWidth - scroller.clientWidth;
  });
  expect(overflow).toBe(0);
});

test("words a person can type stay in their box on an author's own layout", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Typed words",
      `<h1>Typed words</h1><lf-draft id="note"><pre>See ${ADDRESS}</pre></lf-draft>
<lf-group id="ask"><h2>Which build?</h2><lf-options id="pick">
<lf-option id="one">${ADDRESS}</lf-option><lf-option id="two">Neither</lf-option>
</lf-options></lf-group>`,
      { layout: null },
    ),
  );
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await openPage(page, served.url);

  for (const box of ["#note > .lf-markdown-body", "#one"]) {
    const held = page.locator(box);
    await expect(held).toContainText(ADDRESS);
    const past = await held.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(past, box).toBeLessThanOrEqual(0);
  }
});

test("text at twice its size fits a phone in a dial and a side list", async ({
  browser,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Large text",
      `<style>:root { font-size: 200% }</style><h1>Large text</h1>
<lf-dial id="depth"><p class="gist">The short of it.</p><p>The rest.</p></lf-dial>
<lf-tabs id="queue" list="side"><lf-tab id="one" label="One"><p>One.</p></lf-tab>
<lf-tab id="two" label="Two"><p>Two.</p></lf-tab></lf-tabs>`,
    ),
  );
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await openPage(page, served.url);
  await expect(page.getByRole("radio", { name: "Everything" })).toBeInViewport({
    ratio: 1,
  });
  await expect(page.locator("#queue .lf-tabbar")).toBeInViewport({ ratio: 1 });
});
