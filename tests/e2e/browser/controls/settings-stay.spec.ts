/** A control the user sets stays where they pressed it, whatever the page's own code
 *  scrolls in answer, and a press that asks to go somewhere still goes there
 *  (`readings/user-place.ts`, `holdSetting`). */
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
<div id="list"><label id="listed"><input type="checkbox" data-shows="listed-result"> Listed</label>
${paragraphs(12)}<p id="listed-result">The result, further down the list</p></div>
<p><label id="far-pick"><input type="radio" name="go"> Go far away</label></p>
<p><button id="show" type="button" data-shows="auto">Show the part</button></p>
<p><input id="step" type="radio" aria-label="Step two">
  <button id="next" type="button">Next step</button></p>
<p><a id="link" href="#far">Far away</a></p>
<div class="clipped"><p class="wide">Wider than the page</p>
<details name="one" open><summary>First</summary><p class="tall">First body</p></details>
<details name="one"><summary id="second">Second</summary><p class="tall">Second body</p></details></div>
${paragraphs(3)}
<iframe id="frame" title="Preview" srcdoc="${FRAME}"></iframe>
${paragraphs(20)}<h2 id="far">Far away</h2>${paragraphs(20)}
<div id="bar"><label id="stuck"><input type="checkbox" data-shows="auto"> Stuck</label></div>
<script type="module">
  const show = ({ target }) => {
    const shows = target.dataset.shows;
    const frame = document.getElementById("frame").contentDocument;
    if (shows === "listed-result") document.getElementById(shows).scrollIntoView();
    else if (shows) frame.getElementById("part").scrollIntoView({ behavior: shows });
  };
  document.body.addEventListener("input", show);
  new MutationObserver(([{ target }]) => {
    if (target.matches("lf-option[selected]")) show({ target: { dataset: { shows: "auto" } } });
  }).observe(document.body, { attributeFilter: ["selected"], subtree: true });
  document.body.addEventListener("click", (event) => {
    if (event.target.matches("button")) show(event);
    if (event.target.name === "go") location.hash = "far";
    if (event.target.id === "next") {
      document.getElementById("step").click();
      document.getElementById("far").scrollIntoView();
    }
  });
</script>`,
  {
    head:
      "<style>.tall { block-size: 400px } iframe { inline-size: 100%; block-size: 300px }" +
      " #list { block-size: 150px; overflow: auto }" +
      " .clipped { overflow-x: hidden } .wide { min-inline-size: 200vw }" +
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
  async ({ browserName, page, serve }) => {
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

    // Firefox starts a smooth scroll when its compositor gets to it, which on a busy
    // machine can be after the hold.
    const glides = browserName === "firefox" ? [] : ["smooth"];
    for (const id of ["radio", "toggle", "option", ...glides])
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
    await test.step("a list scrolls itself and leaves the page", async () => {
      await start(page.locator("#listed"));
      const at = await pageAt(page);
      await page.locator("#listed").click();
      await scrollSettled(page);
      expect(await pageAt(page)).toBe(at);
      await expect(page.locator("#listed-result")).toBeInViewport();
    });
    await test.step("a press that asks to go somewhere goes there", async () => {
      for (const id of ["show", "next", "far-pick", "link"]) {
        const control = page.locator(`#${id}`);
        const top = await start(control);
        await control.click();
        await expect.poll(() => topOf(control)).toBeLessThan(top - 300);
        await scrollSettled(page);
        if (id !== "show") await expect(page.locator("#far")).toBeInViewport();
      }
    });
  },
);

test(
  "what the user reads stays as Leaf sets a control for them",
  { tag: "@firefox" },
  async ({ context, page, serve }) => {
    const served = await serve(
      leafPage(
        "replayed",
        `<h1>Replayed</h1><lf-playground id="which" label="Which part?"><form>
<label id="two"><input type="checkbox" name="two"> Two</label>
<footer><button>Use it</button><button id="reset" type="reset">Reset</button></footer>
</form><p>The part.</p></lf-playground>${paragraphs(40)}
<div id="clip">${paragraphs(40)}<h2 id="far">Far away</h2>${paragraphs(40)}</div>${paragraphs(40)}
<script type="module">
  document.body.addEventListener("input", () => {
    document.body.dataset.heard = Number(document.body.dataset.heard ?? 0) + 1;
    document.getElementById("far").scrollIntoView();
  });
</script>`,
        { head: "<style>#clip { block-size: 600px; overflow: hidden }</style>" },
      ),
      { packages: ["playground"] },
    );
    await openPage(page, served.url);
    const other = await openPage(await context.newPage(), served.url);
    const heard = (tab: Page, times: number) =>
      expect(tab.locator("body")).toHaveAttribute("data-heard", String(times));

    await page.locator("#two").click();
    await heard(other, 1);
    await scrollSettled(other);
    expect(await pageAt(other), "a setting from another tab").toBe(0);
    await page.keyboard.press("ControlOrMeta+z");
    await heard(page, 2);
    await scrollSettled(page);
    expect(await pageAt(page), "an undo").toBe(0);
    await page.locator("#two").click();
    await heard(page, 3);
    await page.locator("#reset").click();
    await heard(page, 4);
    await scrollSettled(page);
    expect(await pageAt(page), "a reset").toBe(0);

    // The script scrolls the clipped box too, which stays where it stands on the page.
    const clip = other.locator("#clip");
    await other.keyboard.press("Shift");
    await clip.evaluate((node) => {
      node.scrollTop = 0;
      node.scrollIntoView();
      scrollBy({ top: -50, behavior: "instant" });
    });
    await scrollSettled(other);
    const [read, before] = [await pageAt(other), await topOf(clip)];
    await page.locator("#two").click();
    await expect.poll(() => clip.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await scrollSettled(other);
    expect([await pageAt(other), await topOf(clip)]).toEqual([read, before]);
  },
);

test(
  "Reset stays under the press as what it resets changes height",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "reset",
        `<h1>Reset</h1>${paragraphs(4)}<form id="form">
<p><label><input id="more" type="checkbox"> More</label></p><div id="body"></div>
<button id="reset" type="reset">Reset</button></form>${paragraphs(40)}`,
        {
          head: "<style>#form:has(#more:checked) #body { block-size: 120px }</style>",
        },
      ),
    );
    await openPage(page, served.url);
    await page.evaluate(() => {
      scrollTo({ top: 150, behavior: "instant" });
    });
    await page.locator("#more").click();
    const reset = page.locator("#reset");
    await page.keyboard.press("Shift");
    await scrollSettled(page);
    const top = await topOf(reset);
    await reset.click();
    await expect(page.locator("#more")).not.toBeChecked();
    await rendered(page);
    await scrollSettled(page);
    expect(await topOf(reset)).toBe(top);
  },
);

test(
  "a view's choice stays under the press as the preview takes another width",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPage(page, (await serve.authored("course-page")).url);
    const phone = page.getByText("Phone", { exact: true });
    await page.evaluate(() => {
      scrollTo({ top: 65, behavior: "instant" });
    });
    await scrollSettled(page);
    const top = await topOf(phone);
    await phone.click();
    await expect(page.getByRole("radio", { name: "Phone" })).toBeChecked();
    await rendered(page);
    await scrollSettled(page);
    // WebKit scrolls by whole pixels.
    expect(Math.abs((await topOf(phone)) - top)).toBeLessThanOrEqual(1);
  },
);

test(
  "a rail's settings stay under the press at the page's end as the preview grows",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "rail",
        `<h1>Rail</h1><lf-playground id="rail" label="How long?" controls="rail" data-width="available">
<form><fieldset>${Array.from({ length: 14 }, (_, n) => `<label>Setting ${n} <input name="s${n}"></label>`).join("")}</fieldset>
<footer><label id="long"><input type="checkbox" name="long"> Long</label><button>Use this</button></footer></form>
<div id="preview">The preview.</div></lf-playground>`,
        {
          head:
            "<style>#preview { block-size: 1200px }" +
            " #rail:has([name=long]:checked) #preview { block-size: 1400px }</style>",
        },
      ),
      { packages: ["playground"] },
    );
    await page.setViewportSize({ width: 1280, height: 720 });
    await openPage(page, served.url);
    await page.evaluate(() => {
      scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    });
    await scrollSettled(page);
    const long = page.locator("#long");
    for (const turn of ["longer", "shorter"])
      await test.step(turn, async () => {
        const top = await topOf(long);
        await long.click();
        await rendered(page);
        await scrollSettled(page);
        expect(await topOf(long)).toBe(top);
      });
  },
);

test(
  "on a phone, what the user reads stays as a setting lays the preview out anew",
  { tag: ["@firefox", "@webkit"] },
  async ({ browser, browserName, serve }) => {
    const served = await serve(
      leafPage(
        "cards",
        `<h1>Cards</h1><lf-playground id="cards" label="How tall?" controls="top">
<form><fieldset>
  <button id="small" type="button" commandfor="cards" command="--set" value="tall=200&amp;photo=true">Small</button>
</fieldset><fieldset>
  <label id="tall">Tall <input type="range" name="tall" min="200" max="380" value="260"></label>
  <label id="photo"><input type="checkbox" name="photo" checked> Photo</label>
</fieldset><footer><button>Use this</button></footer></form>
<div>${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<article id="card-${n}"><div class="photo"></div><p>Recipe ${n}</p></article>`).join("")}</div></lf-playground>`,
        {
          head:
            "<style>.photo { block-size: calc(var(--lf-playground-field-tall) * 1px) }" +
            // Browsers keep no place where what holds it is laid out anew itself.
            " #cards > div { padding-inline: calc(var(--lf-playground-field-tall) * 0.1px) }" +
            " #cards:has([name=photo]:not(:checked)) .photo { block-size: 210px }" +
            " #cards:has([name=photo]:not(:checked)) > div { padding-inline: 5px }" +
            " article { margin-block-end: 20px }</style>",
        },
      ),
      { packages: ["playground"] },
    );
    const page = await browser.newPage({
      viewport: { width: 390, height: 664 },
      hasTouch: true,
      isMobile: browserName !== "firefox",
    });
    await openPage(page, served.url);
    const card = page.locator("#card-3");
    await page.evaluate(() => {
      const { top } = document.getElementById("card-3")!.getBoundingClientRect();
      scrollBy({ top: top - 60, behavior: "instant" });
    });
    await scrollSettled(page);
    const top = await topOf(card);
    for (const setting of ["#tall input", "#photo", "#small"])
      await test.step(setting, async () => {
        const control = page.locator(setting);
        const { height } = (await page.locator(".photo").first().boundingBox()) ?? {};
        // A key ends the hold the last press left, which would undo this script's scroll.
        await page.keyboard.press("Shift");
        // Playwright's own tap in WebKit scrolls the page to a control that sticks.
        await control.evaluate((node) => {
          const form = node.closest("form")!;
          form.scrollTop +=
            node.getBoundingClientRect().top - form.getBoundingClientRect().top - 40;
        });
        await scrollSettled(page);
        const { x, y, width, height: tall } = (await control.boundingBox())!;
        await page.touchscreen.tap(x + width / 2, y + tall / 2);
        await expect
          .poll(
            async () => (await page.locator(".photo").first().boundingBox())?.height,
          )
          .not.toBe(height);
        await scrollSettled(page);
        // WebKit scrolls by whole pixels.
        expect(Math.abs((await topOf(card)) - top)).toBeLessThanOrEqual(1);
      });
  },
);
