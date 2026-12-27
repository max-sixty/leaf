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
const garden = (added = "") =>
  leafPage(
    "Garden plan",
    `<h1 id="title">Garden plan</h1>
<p id="intro">${INTRO} ${PARAGRAPH}</p>
${Array.from({ length: 12 }, (_, n) => `<p id="p${n}">${PARAGRAPH}</p>`).join("\n")}
<h2 id="water">Watering</h2>
<p id="watering">Water in the evening.</p>${added}
${Array.from({ length: 6 }, (_, n) => `<p id="q${n}">${PARAGRAPH}</p>`).join("\n")}`,
  );

const top = async (locator: Locator) => (await locator.boundingBox())!.y;
const scrollTop = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollTop);

/** The user asks a follow-up in the open card on the introduction. */
async function askInCard(page: Page, serve: ServeFixture) {
  const served = await serve(garden());
  const root = appendComment(served, "Which way do they face?", {
    anchor: { element: "intro", quote: INTRO },
  });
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
) {
  await saveSource(served, page, garden(`<p id="added">${ADDED}</p>`));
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
