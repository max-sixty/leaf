/** An answer arrives in the card the user has open, wherever it places the thread. */
import type { Locator, Page } from "playwright/test";
import { saveSource, textField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import {
  openPage,
  rendered,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { drainBrowserErrors } from "../../harness/watches.ts";
import { wheelStep } from "../margin/helpers.ts";
import {
  appendAgentReply,
  appendComment,
  cardAtRest,
  expectClose,
  marginCard,
  markerFor,
  openMarginCard,
} from "./support.ts";

test.use({ viewport: { width: 1280, height: 800 } });

const INTRO = "The beds run along the fence.";
const ADDED = "Water the new bed twice a week.";
const PARAGRAPH = "The soil near the fence stays damp well into spring. ".repeat(6);
const GATE = `<lf-group id="gate"><h3>Which gate?</h3><lf-options id="gates"><lf-option id="oak" label="Oak">Oak lasts.</lf-option><lf-option id="pine" label="Pine">Pine is cheap.</lf-option></lf-options></lf-group>`;
const garden = (added = "", asks = "") =>
  leafPage(
    "Garden plan",
    `<h1 id="title">Garden plan</h1>
<p id="intro">${INTRO} ${PARAGRAPH}</p>${asks}
${Array.from({ length: 12 }, (_, n) => `<p id="p${n}">${PARAGRAPH}</p>`).join("\n")}
<h2 id="water">Watering</h2>
<p id="watering">Water in the evening.</p>${added}
${Array.from({ length: 6 }, (_, n) => `<p id="q${n}">${PARAGRAPH}</p>`).join("\n")}`,
  );

const ABOUT = { element: "intro", quote: INTRO };

const top = async (locator: Locator) => (await locator.boundingBox())!.y;
const scrollTop = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollTop);

/** The user asks a follow-up in the open card on the introduction. */
async function askInCard(page: Page, serve: ServeFixture, asks = "") {
  const served = await serve(garden("", asks));
  const root = appendComment(served, "Which way do they face?", { anchor: ABOUT });
  await openPage(page, served.baseUrl);
  await openMarginCard(page, root, "intro");
  const card = page.locator(".lf-margin-preview");
  await writeField(
    textField(card, { name: "Reply", exact: true }),
    "How often do I water it?",
  );
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  await cardAtRest(page);
  return { served, root, card };
}

/** The agent adds a passage far below the window, then answers from there. */
async function answerElsewhere(
  page: Page,
  { served, root }: { served: ServedPage; root: string },
  source = garden(`<p id="added">${ADDED}</p>`),
) {
  await saveSource(served, page, source);
  await expect(page.locator("#added")).toBeAttached();
  served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Claude",
    parent: root,
    revision: 2,
    text: "Twice a week. I added it under Watering.",
    anchor: { element: "added", quote: ADDED },
  });
  await told(page);
  await rendered(page);
  await cardAtRest(page);
  // The card's head gains the words the thread was about, marked as changed, which takes
  // the messages under it down as the answer arrives.
  drainBrowserErrors(page, { code: "moved-without-input" });
}

test(
  "an open card stays where it is read as an answer places its thread elsewhere",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const asked = await askInCard(page, serve);
    const { card, root } = asked;
    const before = { card: (await card.boundingBox())!, scroll: await scrollTop(page) };
    const focus = marginCard(page, root);
    await expect(focus).toBeFocused();

    await answerElsewhere(page, asked);
    await expect(card.getByText("Twice a week.")).toBeInViewport({ ratio: 1 });
    await expect(textField(card, { name: "Reply", exact: true })).toBeInViewport();
    const after = (await card.boundingBox())!;
    expectClose(after.x, before.card.x, 1);
    expectClose(after.y, before.card.y, 1);
    expect(await scrollTop(page)).toBe(before.scroll);
    await expect(focus).toBeFocused();

    await test.step("it scrolls with the words it stood by", async () => {
      const gap = after.y - (await top(page.locator("#intro")));
      await page.mouse.move(400, 400);
      await wheelStep(page, 60);
      await scrollSettled(page);
      await rendered(page);
      expectClose((await top(card)) - (await top(page.locator("#intro"))), gap, 1);
    });

    await test.step("closing it leaves the page where it was", async () => {
      const scroll = await scrollTop(page);
      await page.keyboard.press("Escape");
      await expect(card).toBeHidden();
      await rendered(page);
      expect(await scrollTop(page)).toBe(scroll);
    });

    await test.step("going to the thread opens it at its new passage", async () => {
      await page.keyboard.press("t");
      await expect(marginCard(page, root)).toBeVisible();
      await scrollSettled(page);
      await cardAtRest(page);
      await expect(page.locator("#added")).toBeInViewport();
      await expect(card).toBeInViewport({ ratio: 1 });
    });
  },
);

test.describe("a card whose thread an answer moved is still at the words it stands by", () => {
  const tag = ["@firefox", "@webkit"];

  test(
    "as the thread's new passage is in a closed fold",
    { tag },
    async ({ page, serve }) => {
      const asked = await askInCard(page, serve);
      await answerElsewhere(
        page,
        asked,
        garden(`<details><summary>More</summary><p id="added">${ADDED}</p></details>`),
      );
      await expect(marginCard(page, asked.root)).toBeFocused();
      await expect(asked.card.getByText("Twice a week.")).toBeInViewport({ ratio: 1 });
    },
  );

  test(
    "as Resolve goes on to the other thread there",
    { tag },
    async ({ page, serve }) => {
      const asked = await askInCard(page, serve);
      const beside = appendComment(asked.served, "How long are they?", {
        anchor: ABOUT,
      });
      await answerElsewhere(page, asked);
      const scroll = await scrollTop(page);
      await sending(page, "the resolution", () =>
        asked.card.locator(".lf-resolve").click(),
      );
      await expect(marginCard(page, beside)).toBeFocused();
      await cardAtRest(page);
      expect(await scrollTop(page)).toBe(scroll);
    },
  );

  test("as the user presses those words", { tag }, async ({ page, serve }) => {
    const asked = await askInCard(page, serve);
    await answerElsewhere(page, asked);
    const words = (await page.locator("#intro").boundingBox())!;
    await page.mouse.click(words.x + words.width / 2, words.y + words.height - 8);
    await rendered(page);
    await cardAtRest(page);
    await expect(asked.card).toBeVisible();
  });

  test("as `q` goes on to the next question", { tag }, async ({ page, serve }) => {
    const asked = await askInCard(page, serve, GATE);
    await answerElsewhere(
      page,
      asked,
      garden(
        `<p id="added">${ADDED}</p>${GATE.replace(/"(gate|oak|pine)/g, '"far-$1')}`,
        GATE,
      ),
    );
    await page.keyboard.press("q");
    await scrollSettled(page);
    await expect(page.locator("#gate")).toBeFocused();
  });
});

test("the mark at a thread's new passage takes its open card there", async ({
  page,
  serve,
}) => {
  const asked = await askInCard(page, serve);
  await answerElsewhere(page, asked);
  await page.locator("#added").scrollIntoViewIfNeeded();
  await scrollSettled(page);
  await rendered(page);
  await markerFor(page, "added").click();
  await cardAtRest(page);
  await expect(asked.card).toBeInViewport({ ratio: 1 });
  expect(
    Math.abs((await top(asked.card)) - (await top(page.locator("#added")))),
  ).toBeLessThan(80);
});

test(
  "a reload leaves the page where it stands under a card its answers made taller",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    // No room beside the words, so the card stands over or under them.
    await page.setViewportSize({ width: 760, height: 800 });
    const served = await serve(garden());
    const root = appendComment(served, "Which way do they face?", {
      anchor: { element: "p3", quote: "The soil near the fence" },
    });
    await openPage(page, served.baseUrl);
    await page
      .locator("#p3")
      .evaluate((node) =>
        scrollTo(0, scrollY + node.getBoundingClientRect().top - 350),
      );
    await rendered(page);
    await openMarginCard(page, root, "p3");
    await cardAtRest(page);
    const opened = (await marginCard(page, root).boundingBox())!.height;
    for (const text of ["South.", "The ones by the gate face east."])
      appendAgentReply(served, root, `${text} ${PARAGRAPH.slice(0, 106)}`);
    await told(page);
    await rendered(page);
    await cardAtRest(page);
    expect((await marginCard(page, root).boundingBox())!.height).toBeGreaterThan(
      opened + 100,
    );
    const before = await scrollTop(page);

    await page.reload();
    await expect(marginCard(page, root)).toBeVisible();
    await rendered(page);
    await cardAtRest(page);
    await scrollSettled(page);

    expect(await scrollTop(page)).toBe(before);
  },
);
