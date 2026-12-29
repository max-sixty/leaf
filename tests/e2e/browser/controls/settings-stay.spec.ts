/** A control the user sets stays where they pressed it, whatever the page's own code
 *  scrolls in answer, and a press that asks to go somewhere still goes there
 *  (`readings/user-place.ts`, `settingHoldLayer`). */
import type { Locator, Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, scrollSettled } from "../../harness/waits.ts";

// The page's own code scrolls here, which the shift watch reads as Leaf's.
test.use({ watchShifts: false });

const paragraphs = (count: number) =>
  "<p>The shuttle runs every hour, on weekdays and at weekends alike.</p>".repeat(
    count,
  );
const FRAME =
  "<style>p { block-size: 1500px }</style><p>Top</p><h2 id=part>Part</h2><p>End</p>";
const PAGE = leafPage(
  "settings",
  `<h1>Settings</h1>${paragraphs(12)}
<p><label id="radio"><input type="radio" name="part" data-shows="auto"> Part</label></p>
<p><label id="smooth"><input type="checkbox" data-shows="smooth"> Glide to the part</label></p>
<p><input id="range" type="range" aria-label="Depth" data-shows="auto"></p>
<p><button id="toggle" type="button" aria-pressed="false" data-shows="auto">Toggle</button></p>
<lf-group id="ask" label="Which part?"><h2>Which part?</h2><lf-options id="parts">
  <lf-option id="option" label="Part"><strong>Part</strong> <span>The second part.</span></lf-option>
  <lf-option id="top" label="Top"><strong>Top</strong> <span>The first part.</span></lf-option>
</lf-options></lf-group>
<p><button id="show" type="button" data-shows="auto">Show the part</button></p>
<p><a id="link" href="#far">Far away</a></p>
<details name="one" open><summary>First</summary><p class="tall">First body</p></details>
<details name="one"><summary id="second">Second</summary><p class="tall">Second body</p></details>
${paragraphs(3)}
<iframe id="frame" title="Preview" srcdoc="${FRAME}"></iframe>
${paragraphs(20)}<h2 id="far">Far away</h2>${paragraphs(20)}
<div id="bar"><label id="stuck"><input type="checkbox" data-shows="auto"> Stuck</label></div>
<script type="module">
  const show = ({ target }) => {
    const behavior = target.dataset.shows;
    const frame = document.getElementById("frame").contentDocument;
    if (behavior) frame.getElementById("part").scrollIntoView({ behavior });
  };
  document.body.addEventListener("input", show);
  new MutationObserver(([{ target }]) => {
    if (target.matches("lf-option[selected]")) show({ target: { dataset: { shows: "auto" } } });
  }).observe(document.body, { attributeFilter: ["selected"], subtree: true });
  document.body.addEventListener("click", (event) => {
    if (event.target.matches("button")) show(event);
  });
</script>`,
  {
    head:
      "<style>.tall { block-size: 400px } iframe { inline-size: 100%; block-size: 300px }" +
      " #bar { position: sticky; inset-block-end: 0 }</style>",
  },
);

const topOf = (control: Locator) =>
  control.evaluate((node) => Math.round(node.getBoundingClientRect().top));
const pageAt = (page: Page) => page.evaluate(() => Math.round(scrollY));
const frameAt = (page: Page) =>
  page.evaluate(() => {
    const frame = document.querySelector("iframe")!.contentWindow!;
    return Math.round(frame.scrollY);
  });

test(
  "a control the user sets stays under the press as the page's code scrolls",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    await openPage(page, (await serve(PAGE)).url);
    const part = await page.evaluate(() => {
      const frame = document.querySelector("iframe")!;
      return Math.round(
        frame.contentDocument!.getElementById("part")!.getBoundingClientRect().top,
      );
    });
    const start = async (control: Locator) => {
      // A key ends the hold the last press left, which would undo this script's scroll.
      await page.keyboard.press("Shift");
      await page.evaluate(() => {
        document.querySelector("iframe")!.contentWindow!.scrollTo(0, 0);
      });
      await control.evaluate((node) => {
        node.scrollIntoView({ block: "center" });
      });
      await scrollSettled(page);
      return topOf(control);
    };

    for (const id of ["radio", "smooth", "toggle", "option"])
      await test.step(id, async () => {
        const control = page.locator(`#${id}`);
        const top = await start(control);
        await control.click();
        await expect.poll(() => frameAt(page)).toBe(part);
        await scrollSettled(page);
        expect(await topOf(control)).toBe(top);
      });
    await test.step("a key on a range", async () => {
      const range = page.locator("#range");
      const top = await start(range);
      await range.focus();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => frameAt(page)).toBe(part);
      await scrollSettled(page);
      expect(await topOf(range)).toBe(top);
    });
    await test.step("a section closing above the one opened", async () => {
      const summary = page.locator("#second");
      const top = await start(summary);
      await summary.click();
      await rendered(page);
      expect(await topOf(summary)).toBe(top);
    });
    await test.step("a stuck control keeps what is read", async () => {
      await start(page.locator("#radio"));
      const at = await pageAt(page);
      await page.locator("#stuck").click();
      await expect.poll(() => frameAt(page)).toBe(part);
      await scrollSettled(page);
      expect(await pageAt(page)).toBe(at);
    });
    await test.step("a button and a link go where they say", async () => {
      for (const id of ["show", "link"]) {
        const control = page.locator(`#${id}`);
        const top = await start(control);
        await control.click();
        await expect.poll(() => topOf(control)).toBeLessThan(top - 300);
        await scrollSettled(page);
      }
      await expect(page.locator("#far")).toBeInViewport();
    });
  },
);
