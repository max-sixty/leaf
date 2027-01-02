/** The open thread between its card and the floating panel, as its passage stops showing
 *  and shows again: where it is drawn, and what the user in it keeps hold of. */
import { type Browser, devices, type Locator, type Page } from "playwright/test";
import {
  appendComment,
  commentOn,
  dispatchTouch,
  openPanelThread,
  PANEL_THREAD,
  panelField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import {
  marginsLaidOut,
  openNewPage,
  openPage,
  PANEL,
  panelSettled,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { rowFor } from "./helpers.ts";

test.use({ watchShifts: false });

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

test(
  "the wheel over the panel's open view leaves the page where it is",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const short = await appendComment(served, "Which job comes first?");
    const long = await appendComment(served, "Every job, in order. ".repeat(200));
    await openPage(page, served.url);
    const view = page.locator(".lf-fp-view");
    const scrolled = () => page.evaluate(() => window.scrollY);
    await page.evaluate(() => window.scrollTo(0, 400));
    for (const thread of [short, long]) {
      await openPanelThread(page, thread);
      await panelSettled(page, true, "thread");
      await scrollSettled(page);
      const at = await scrolled();
      // From the top, one turn reaches the long thread's end and the next go past it.
      await view.evaluate((node) => node.scrollTo(0, 0));
      for (const part of [".lf-fp-view", ".lf-fp-head", ".lf-fp-field"]) {
        const box = (await page.locator(part).boundingBox())!;
        await page.mouse.move(box.x + 80, box.y + box.height / 2);
        for (const turn of [20_000, 300, 300, -20_000, -300, -300]) {
          await page.mouse.wheel(0, turn);
          await scrollSettled(page);
        }
        // A glide: small turns, each before the last has settled.
        for (let turn = 0; turn < 60; turn += 1)
          await page.mouse.wheel(0, turn < 30 ? 120 : -120);
        await scrollSettled(page);
        expect(await scrolled()).toBe(at);
      }
      // The page hears this wheel after those, and moves by it alone.
      await page.mouse.move(20, 300);
      await page.mouse.wheel(0, 100);
      await expect.poll(scrolled).toBe(at + 100);
    }
    await openPanelThread(page, long);
    await panelSettled(page, true, "thread");
    await view.evaluate((node) => node.scrollTo(0, 0));
    const box = (await view.boundingBox())!;
    await page.mouse.move(box.x + 80, box.y + 20);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => view.evaluate((node) => node.scrollTop)).toBe(200);
  },
);

test(
  "a wheel with Shift held still scrolls a wide table in the panel's thread",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const row = (cell: string) => `|${` ${cell} |`.repeat(40)}`;
    const thread = await appendComment(
      served,
      [row("Job"), row("---"), row("seven")].join("\n"),
    );
    await openPage(page, served.url);
    await openPanelThread(page, thread);
    await panelSettled(page, true, "thread");
    // macOS turns a mouse's wheel sideways itself, so a Mac's browser leaves this turn
    // alone: the test reads whether Leaf did too.
    await page.evaluate(() =>
      window.addEventListener("wheel", (event) => {
        document.documentElement.dataset["kept"] = String(event.defaultPrevented);
      }),
    );
    const cell = (await page.locator(".lf-fp-view td").first().boundingBox())!;
    await page.mouse.move(cell.x + 10, cell.y + 5);
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, -100);
    await expect(page.locator("html")).toHaveAttribute("data-kept", "true");
    await page.mouse.wheel(0, 100);
    await expect(page.locator("html")).toHaveAttribute("data-kept", "false");
  },
);

test("a finger's swipe past the end of the panel's thread leaves the page", async ({
  browser,
  serve,
}) => {
  const served = await serve(LONG_PAGE);
  const thread = await appendComment(served, "Every job, in order. ".repeat(200));
  const page = await openNewPage(browser, served.url, devices["Pixel 7"]);
  await openPanelThread(page, thread);
  await panelSettled(page, true, "thread");
  const view = page.locator(".lf-fp-view");
  const box = (await view.boundingBox())!;
  const phone = await page.context().newCDPSession(page);
  const swipeUp = async () => {
    const x = box.x + 80;
    const y = box.y + box.height / 2;
    await dispatchTouch(phone, "touchStart", [[x, y]]);
    for (let moved = 40; moved <= 240; moved += 40)
      await dispatchTouch(phone, "touchMove", [[x, y - moved]]);
    await dispatchTouch(phone, "touchEnd", []);
    await scrollSettled(page);
  };
  await view.evaluate((node) => node.scrollTo(0, 0));
  await swipeUp();
  expect(await view.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await view.evaluate((node) => node.scrollTo(0, node.scrollHeight));
  await swipeUp();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.close();
});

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

test("a version without the passage leaves the user in the message they edit", async ({
  browser,
  serve,
}) => {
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
});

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
