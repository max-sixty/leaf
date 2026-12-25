/** The open thread between its card and the floating panel, as its passage stops showing
 *  and shows again: where it is drawn, and what the user in it keeps hold of. */
import type { Browser, Locator, Page } from "playwright/test";
import { PANEL_THREAD, panelField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import {
  marginsLaidOut,
  openPage,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { commentOn, openNewPage, rowFor } from "./helpers.ts";

test.use({ watchShifts: false });

const PANEL = ".lf-floating-panel";
const CARD = ".lf-margin-preview";
const FOLDED_PAGE = leafPage(
  "a passage in a section that folds",
  `<details id="fold" open><summary>Sailings</summary>
    <p id="folded-words">Winter sailings leave when the captain says so.</p>
  </details><div style="height: 2400px"></div><p>The end of the page.</p>`,
);
const REMOVED_PARAGRAPH = '<p id="starts">The builder starts on the tenth.</p>';
const REMOVED_SOURCE = leafPage(
  "a paragraph that goes",
  `<p>Before.</p>${REMOVED_PARAGRAPH}<p>After.</p>`,
);

async function setFolded(page: Page, folded: boolean): Promise<void> {
  await page.locator("#fold").evaluate((el, open) => {
    (el as HTMLDetailsElement).open = open;
  }, !folded);
  await marginsLaidOut(page);
  await rendered(page);
}

async function openCard(page: Page): Promise<void> {
  await resized(page, 1440, 900);
  await rowFor(page, "folded-words").locator(".lf-margin-marker").click();
  await expect(page.locator(`${CARD} leaf-text`)).toBeFocused();
}

async function tabBackTo(page: Page, control: Locator): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press("Shift+Tab");
    if (await control.evaluate((node) => node.matches(":focus"))) return;
  }
  throw new Error("Shift+Tab never reached the control");
}

async function openMessageEdit(browser: Browser, serve: ServeFixture) {
  const served = await serve(REMOVED_SOURCE, {
    events: [commentOn("starts", "Ten from when?")],
  });
  const page = await openNewPage(browser, served.baseUrl, {
    viewport: { width: 1440, height: 900 },
  });
  await rowFor(page, "starts").locator(".lf-margin-marker").click();
  await page.locator(`${CARD} .lf-msg-text`).dblclick();
  await expect(page.locator(`${CARD} .lf-msg-editor leaf-text`)).toBeFocused();
  await page.keyboard.press("End");
  return {
    page,
    served,
    async removeParagraph() {
      await served.publish(
        2,
        REMOVED_SOURCE.replace(REMOVED_PARAGRAPH, ""),
        "The builder goes",
      );
      await told(page);
    },
  };
}

test("a passage showing again leaves the reply being typed in the panel", async ({
  browser,
  serve,
}) => {
  for (const scrolled of [false, true]) {
    await test.step(scrolled ? "scrolled-away" : "in-view", async () => {
      const served = await serve(FOLDED_PAGE, { events: [commentOn("folded-words")] });
      const page = await openNewPage(browser, served.url, {
        viewport: { width: 1440, height: 900 },
      });
      await openCard(page);
      await page.keyboard.type("Ask ");
      await setFolded(page, true);
      const field = panelField(page);
      await expect(field).toBeFocused();
      if (scrolled) {
        await page.mouse.move(400, 400);
        await page.mouse.wheel(0, 1800);
        await page.waitForFunction(() => window.scrollY > 1500);
        await scrollSettled(page);
      }
      await page.keyboard.type("the ");

      await setFolded(page, false);
      const stood = await page.evaluate(() => window.scrollY);
      await page.keyboard.type("captain");
      await rendered(page);
      expect(await page.evaluate(() => window.scrollY)).toBe(stood);
      await expect(field).toBeFocused();
      await expect(field).toHaveJSProperty("value", "Ask the captain");
      if (scrolled) return;

      for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");
      await expect(page.locator(`${PANEL} :focus`)).toHaveCount(0);
      await rendered(page);
      await expect(page.locator(PANEL_THREAD)).toBeVisible();
      await expect(page.locator(CARD)).toBeHidden();
      await page.locator(PANEL).getByRole("button", { name: "Show on page" }).click();
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      await expect(page.locator(`${CARD} leaf-text`)).toHaveJSProperty(
        "value",
        "Ask the captain",
      );
    });
  }
});

test("fold and unfold preserve focus on thread controls and route back to the card", async ({
  page,
  serve,
}) => {
  const served = await serve(FOLDED_PAGE, { events: [commentOn("folded-words")] });
  await openPage(page, served.url);
  await openCard(page);
  const card = page.locator(CARD);
  const panel = page.locator(PANEL);
  const cardReply = card.locator("leaf-text");
  const marker = rowFor(page, "folded-words").locator(".lf-margin-marker");
  const showOnPage = panel.getByRole("button", { name: "Show on page" });

  for (const control of ["Resolve", "Close"] as const) {
    await test.step(`hiding keeps user on card ${control}`, async () => {
      const name = new RegExp(`^${control}`);
      await tabBackTo(page, card.getByRole("button", { name }));
      await setFolded(page, true);
      await expect(card).toBeHidden();
      await expect(panel.getByRole("button", { name })).toBeFocused();
      await setFolded(page, false);
      await marker.click();
      await expect(cardReply).toBeFocused();
    });
  }

  for (const [route, lands] of [
    ["marker", "leaf-text"],
    ["Show on page", ".lf-page-thread"],
  ] as const) {
    await test.step(`press via ${route} brings thread back to card`, async () => {
      await setFolded(page, true);
      await expect(panelField(page)).toBeFocused();
      await expect(showOnPage).toHaveCount(0);
      await setFolded(page, false);
      await expect(showOnPage).toBeVisible();
      await (route === "marker" ? marker : showOnPage).click();
      await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
      await expect(card.locator(lands)).toBeFocused();
    });
  }

  for (const control of ["Close", "Resolve"] as const) {
    await test.step(`showing again leaves user on panel ${control}`, async () => {
      await (control === "Close" ? cardReply : marker).click();
      await expect(cardReply).toBeFocused();
      await setFolded(page, true);
      await expect(panelField(page)).toBeFocused();
      const button = panel.getByRole("button", { name: new RegExp(`^${control}`) });
      await tabBackTo(page, button);
      await setFolded(page, false);
      await expect(button).toBeFocused();
      if (control === "Resolve") {
        await sending(page, "the resolution", () => page.keyboard.press("Enter"));
        expect((await served.readEvents()).at(-1)?.kind).toBe("resolve");
      } else {
        await page.keyboard.press("Enter");
        await expect(page.locator(PANEL_THREAD)).toHaveCount(0);
        await expect(card).toBeHidden();
      }
    });
  }
});

test(
  "a version without the passage leaves the user in the message they edit",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    for (const words of ["Ten from when?", "Ten from when, though?"] as const) {
      await test.step(words, async () => {
        const { page, served, removeParagraph } = await openMessageEdit(browser, serve);
        if (words !== "Ten from when?") {
          await page.keyboard.press("Backspace");
          await page.keyboard.type(", though?");
        }
        await page.keyboard.press("ArrowLeft");
        await removeParagraph();
        const editor = page.locator(`${PANEL_THREAD} .lf-msg-editor leaf-text`);
        await expect(editor).toBeFocused();
        await page.keyboard.type(" exactly");
        const said = `${words.slice(0, -1)} exactly?`;
        await expect(editor).toHaveJSProperty("value", said);
        await sending(page, "the edit", () => page.keyboard.press("Enter"));
        const saved = (await served.readEvents()).at(-1);
        expect([saved?.kind, saved?.["text"]]).toEqual(["edit", said]);
      });
    }
  },
);

test("a version without the passage leaves the user on the edit's control", async ({
  browser,
  serve,
}) => {
  for (const control of ["Save", "Discard"] as const) {
    await test.step(control, async () => {
      const { page, removeParagraph } = await openMessageEdit(browser, serve);
      await page.keyboard.type(" The fifth?");
      const name = new RegExp(`^${control}`);
      await tabBackTo(page, page.locator(CARD).getByRole("button", { name }));
      await page.evaluate(() => {
        const win = window as Window & { __lfEntered?: number };
        win.__lfEntered = 0;
        document.addEventListener(
          "focusin",
          (e) => {
            if ((e.target as Element | null)?.localName === "leaf-text") {
              win.__lfEntered = (win.__lfEntered ?? 0) + 1;
            }
          },
          true,
        );
      });
      await removeParagraph();
      const panel = page.locator(PANEL_THREAD);
      await expect(panel.getByRole("button", { name })).toBeFocused();
      await expect(panel.locator(".lf-msg-editor leaf-text")).toHaveJSProperty(
        "value",
        "Ten from when? The fifth?",
      );
      expect(
        await page.evaluate(
          () => (window as Window & { __lfEntered?: number }).__lfEntered,
        ),
      ).toBe(0);
    });
  }
});

const REWRITTEN_WORDS = "I start building when you say the plan is good.";
// The section's lists are wider than its prose, so a card has room beside the prose and
// none beside the whole section.
const REWRITTEN_PAGE = leafPage(
  "a passage rewritten under its card",
  `<h1 id="plan">The plan</h1>
  <section id="typing"><h2>What typing should do</h2>
    <div class="lists"><ul><li>Every file, matches marked</li></ul>
    <ul><li>Only the files that match</li></ul></div>
    <p>Hiding is what makes the box useful in a folder with hundreds of files.
    ${REWRITTEN_WORDS}</p>
  </section>
  <section id="reach"><h2>How far search reaches</h2>
    <p>Search covers the folder that is open, since the page only knows what it shows.</p>
    <p>Reaching further needs a request of its own on the server.</p>
  </section>`,
).replace(
  "</head>",
  `<style>main { max-width: 860px; margin: 0 auto; } p { max-width: 34rem; }
  .lists { display: grid; grid-template-columns: 1fr 1fr; }</style></head>`,
);

/** The starts of the paragraphs and headings that `box` lies over. */
const wordsUnder = (
  page: Page,
  box: { x: number; y: number; width: number; height: number },
) =>
  page.evaluate(({ x, y, width, height }) => {
    const drawn = (node: Element) => {
      const words = document.createRange();
      words.selectNodeContents(node);
      return [...words.getClientRects()];
    };
    return [...document.querySelectorAll("main :is(h2, p, li)")]
      .filter((node) =>
        drawn(node).some(
          (r) =>
            r.left < x + width && r.right > x && r.top < y + height && r.bottom > y,
        ),
      )
      .map((node) => node.textContent!.trim().replace(/\s+/g, " ").slice(0, 40));
  }, box);

// The user reads a thread in its card, with no words typed, as a version rewrites the
// passage it is about.
test("a card being read stays put, clear of the words that replace its passage", async ({
  browser,
  serve,
}) => {
  const served = await serve(REWRITTEN_PAGE, {
    events: [commentOn("typing", "Is the plan good?", REWRITTEN_WORDS)],
  });
  const page = await openNewPage(browser, served.baseUrl, {
    viewport: { width: 1280, height: 800 },
  });
  await page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click();
  const card = page.locator(CARD);
  await expect(card).toContainText("Is the plan good?");
  await card.locator(".lf-msg-text").click();
  await marginsLaidOut(page);
  await rendered(page);
  const before = (await card.boundingBox())!;
  expect(await wordsUnder(page, before)).toEqual([]);

  const replacement = "Built as you picked, and typing now hides the rest.";
  await served.publish(
    2,
    REWRITTEN_PAGE.replace(REWRITTEN_WORDS, replacement),
    "Say it is built",
  );
  await told(page);
  await expect(page.locator("#typing")).toContainText(replacement);
  await marginsLaidOut(page);
  await rendered(page);
  const shown = page.locator(`${CARD}:visible, ${PANEL_THREAD}:visible`);
  await expect(shown).toContainText("Is the plan good?");
  const after = (await shown.boundingBox())!;
  expect
    .soft(
      { x: Math.round(after.x), y: Math.round(after.y) },
      "the card stands where the user was reading it",
    )
    .toEqual({ x: Math.round(before.x), y: Math.round(before.y) });
  expect
    .soft(await wordsUnder(page, after), "the card covers none of the page's words")
    .toEqual([]);
});
