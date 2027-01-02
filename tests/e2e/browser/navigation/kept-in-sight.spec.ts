/** What a page keeps in sight with ordinary CSS, such as a sticky heading over each group
 *  of a list, covers nothing Leaf takes the user to, whichever route takes them there and
 *  with nothing about it declared to Leaf. */
import type { Page } from "playwright/test";
import { appendComment, openPanelThread } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { nextControl, openPage, rendered, scrollSettled } from "../../harness/waits.ts";

test.use({ watchShifts: false });

const question = (at: string) =>
  `<lf-group id="ask-${at}"><h3>Settle ${at}?</h3><lf-options id="options-${at}">` +
  `<lf-option id="yes-${at}">Yes</lf-option><lf-option id="no-${at}">No</lf-option>` +
  `</lf-options></lf-group>`;
/** Ten rows, each a `tag`, with a question in three of them. */
const rows = (group: number, tag: string, cell = (words: string) => words) =>
  Array.from({ length: 10 }, (_, r) => {
    const at = `${group}-${r}`;
    const words =
      `<p id="words-${at}">Row ${at} says what there is to ` +
      `<a id="link-${at}" href="#row-0-0">settle</a>.</p>`;
    return `<${tag} id="row-${at}">${cell(words + (r % 4 === 1 ? question(at) : ""))}</${tag}>`;
  }).join("");
const GROUPS = [0, 1, 2, 3];
const LISTS = GROUPS.map(
  (g) =>
    `<section><header><h2>Group ${g}</h2></header><ul>${rows(g, "li")}</ul>` +
    `<footer>Group ${g} ends</footer></section>`,
).join("");
const TABLES = GROUPS.map(
  (g) =>
    `<table><thead><tr><th>Group ${g}</th></tr></thead><tbody>` +
    `${rows(g, "tr", (words) => `<td>${words}</td>`)}</tbody></table>`,
).join("");
const STYLE = `
  header, th { position: sticky; top: 0; z-index: 1; height: 44px; background: #dde; }
  footer { position: sticky; bottom: 0; z-index: 1; height: 40px; background: #dde; }
  h2 { margin: 0; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { min-height: 70px; }
  table { display: table; overflow: visible; width: 100%; border-spacing: 0; }
  #list { height: 420px; overflow: auto; }
`;
const keptPage = (title: string, body: string) =>
  leafPage(
    title,
    `<h1>Things to settle</h1><p><a id="go" href="#row-2-5">Row 2-5</a></p>${body}`,
    { head: `<style>${STYLE}</style>`, layout: null },
  );
const LIST = `<div id="list" tabindex="0">${LISTS}</div>`;
const PAGES = {
  "the window": keptPage("Window", LISTS),
  "a padded list that scrolls": keptPage(
    "List",
    `<style>#list { padding: 24px; }</style>${LIST}`,
  ),
  "a list below the window's foot": keptPage(
    "Far list",
    `<div style="height: 1500px"></div>${LIST}<div style="height: 1500px"></div>`,
  ),
  "a table": keptPage("Table", TABLES),
  "groups whose headings differ in size": keptPage(
    "Sizes",
    "<style>header { width: 40%; } section:nth-of-type(odd) > header { height: 80px; }" +
      `</style>${LISTS}`,
  ),
};

/** What stands over the first and the last words of `selector`'s box, as the user sees
 *  them: nothing where both are its own, or for a control its question's. */
const over = (page: Page, selector: string) =>
  page.evaluate((selector) => {
    const box = document.querySelector(selector)!;
    const own = box.closest("lf-group") ?? box;
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const lines: DOMRect[] = [];
    while (texts.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      if (texts.currentNode.nodeValue!.trim()) lines.push(...range.getClientRects());
    }
    if (!lines.length) lines.push(box.getBoundingClientRect());
    return [lines[0]!, lines.at(-1)!].flatMap(({ left, top, bottom }) =>
      [top + 2, bottom - 2].flatMap((y) => {
        const on = document
          .elementsFromPoint(left + 2, y)
          .find((at) => !at.closest(".lf-chrome"));
        return on && own.contains(on)
          ? []
          : [`${box.id} at ${Math.round(y)}: ${on?.textContent?.slice(0, 40)}`];
      }),
    );
  }, selector);

for (const [scrolls, html] of Object.entries(PAGES))
  test(`a plain sticky heading covers nothing Leaf lands on in ${scrolls}`, async ({
    page,
    serve,
    browserName,
  }) => {
    const served = await serve(html, { packages: ["default"] });
    await appendComment(served, "About this row.", {
      id: "about",
      anchor: { element: "words-2-6", quote: "what there is" },
    });
    await page.setViewportSize({ width: 1200, height: 800 });
    await openPage(page, served.url);
    const landed = async (selector: string) => {
      await scrollSettled(page);
      await rendered(page);
      return over(page, selector);
    };

    await test.step("the next and the previous question", async () => {
      for (const key of ["q", "q", "q", "q", "q", "Shift+q", "Shift+q", "Shift+q"]) {
        await page.keyboard.press(key);
        expect.soft(await landed("lf-group:focus-within"), key).toEqual([]);
      }
    });

    await test.step("Tab back out from under a heading", async () => {
      await page.locator("#link-3-2").focus();
      for (let n = 0; n < 12; n += 1) {
        await page.keyboard.press(`Shift+${nextControl(browserName)}`);
        expect.soft(await landed(":focus"), `Shift+Tab ${n}`).toEqual([]);
      }
    });

    await test.step("a link to an id", async () => {
      await page.locator("#go").click();
      expect.soft(await landed("#row-2-5")).toEqual([]);
    });

    await test.step("a widget's scrollIntoView", async () => {
      for (const block of ["start", "nearest", "end"] as const) {
        await page.evaluate(async (block) => {
          const { scrollIntoView } = await import("/runtime/leaf.js" as string);
          document
            .querySelector(`#row-${block === "end" ? "0-0" : "3-9"}`)!
            .scrollIntoView();
          scrollIntoView(document.querySelector("#row-1-3"), { block });
        }, block);
        expect.soft(await landed("#row-1-3"), block).toEqual([]);
      }
    });

    await test.step("the same landing again, which moves nothing", async () => {
      const land = () =>
        page.evaluate(async () => {
          const { scrollIntoView } = await import("/runtime/leaf.js" as string);
          const row = document.querySelector("#row-2-0")!;
          scrollIntoView(row, { block: "start" });
          return row.getBoundingClientRect().top;
        });
      await page.evaluate(() => document.querySelector("#row-3-9")!.scrollIntoView());
      const first = await land();
      expect.soft(await landed("#row-2-0")).toEqual([]);
      expect.soft(await land()).toBe(first);
    });

    await test.step("a thread opened from the panel", async () => {
      await openPanelThread(page, "about");
      // The link stands on the passage's line.
      expect.soft(await landed("#link-2-6")).toEqual([]);
    });

    await test.step("an address that names an id", async () => {
      await page.goto("about:blank");
      await openPage(page, `${served.url}#row-2-5`);
      expect.soft(await landed("#row-2-5")).toEqual([]);
    });
  });

test("a question taller than its list arrives with its title below the heading", async ({
  page,
  serve,
}) => {
  const tall = `<style>h3 { margin-block-end: 400px; }</style>${LIST}`;
  const served = await serve(keptPage("Tall", tall), { packages: ["default"] });
  await page.setViewportSize({ width: 1200, height: 800 });
  await openPage(page, served.url);
  for (const key of ["q", "q", "Shift+q", "q"]) {
    await page.keyboard.press(key);
    await scrollSettled(page);
    await rendered(page);
    expect.soft(await over(page, "lf-group:focus-within h3"), key).toEqual([]);
  }
});

test(
  "a list fixed down the side, over the words' start, sends no question to the foot",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const filler = '<div style="height: 1200px"></div>';
    const served = await serve(
      leafPage(
        "Side",
        `<nav id="side"><a href="#ask-b">B</a></nav><lf-tabs id="tabs" flow="page">` +
          ["a", "b"]
            .map(
              (at) =>
                `<lf-tab id="tab-${at}" label="Tab ${at}">${filler}${question(at)}${filler}</lf-tab>`,
            )
            .join("") +
          "</lf-tabs>",
        {
          head:
            "<style>#side { position: fixed; z-index: 2; inset: 24px auto 24px 0; width: 90px; }" +
            " lf-tab { margin: 0; padding-inline: 0; }</style>",
          layout: null,
        },
      ),
      { packages: ["default"] },
    );
    await page.setViewportSize({ width: 1200, height: 800 });
    await openPage(page, served.url);
    for (const at of ["a", "b", "a"]) {
      await page.keyboard.press("q");
      await scrollSettled(page);
      await rendered(page);
      const ask = page.locator("lf-group:focus-within");
      await expect(ask).toHaveId(`ask-${at}`);
      const { x, y } = (await ask.locator("h3").boundingBox())!;
      expect(x, "the list stands over the words").toBeLessThan(90);
      expect.soft(y, at).toBeLessThan(200);
    }
  },
);

test(
  "a question after a sticky side list arrives at the window's top, not below the list",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "Side list",
        `<h1>Notes</h1><div style="display: flex; height: 1500px">` +
          `<nav style="position: sticky; top: 0; height: 600px">Every note</nav></div>` +
          `${question("after")}<div style="height: 1500px"></div>`,
        { layout: null },
      ),
    );
    await page.setViewportSize({ width: 1200, height: 800 });
    await openPage(page, served.url);
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.keyboard.press("q");
    await scrollSettled(page);
    const { y } = (await page.locator("#ask-after").boundingBox())!;
    expect(y).toBeLessThan(40);
  },
);
