/** The two examples that draw their page's threads themselves: what an answer moves as it
 *  arrives, and where the reply key writes. */
import type { Locator, Page } from "playwright/test";
import { textField, writeField } from "../../harness/actions.ts";
import { serveExample } from "../../harness/examples.ts";
import { expect, test } from "../../harness/fixtures.ts";
import type { ServedPage } from "../../harness/serve.ts";
import { openPage, sending, told } from "../../harness/waits.ts";
import { dragWords } from "../send-placement/helpers.ts";
import { appendAgentReply } from "../threads/support.ts";

const LONG =
  "Twice a night, at 21:00 and 03:00, and each run reads only the photos taken since " +
  "the one before it. ".repeat(8);

const topsOf = (rows: Locator) =>
  rows.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));

/** Send `words`, written in the box the user is in, and return the message the log holds
 *  for them. */
async function sendWritten(page: Page, served: ServedPage, words: string) {
  await sending(page, words, () => page.keyboard.press("Enter"));
  const said = (await served.readEvents()).find((event) => event["text"] === words);
  return said as unknown as { readonly id: string; readonly parent?: string };
}
/** Write `words` in `box` and send them. */
async function send(page: Page, served: ServedPage, box: Locator, words: string) {
  await writeField(box, words);
  return sendWritten(page, served, words);
}

test("an answer to a quick question arrives beside it and moves nothing", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const served = await serveExample(serve, "developer/quick-questions");
  await openPage(page, served.url);
  const list = page.locator("#questions");
  const asked = await send(
    page,
    served,
    textField(list, { name: "Question", exact: true }),
    "when does the census run?",
  );
  const rows = list.getByRole("listitem");
  const row = rows.filter({ hasText: "when does the census run?" });
  await expect(rows.first()).toContainText("when does the census run?");
  const before = await topsOf(rows);

  appendAgentReply(served, asked.id, LONG);
  await expect(row).toContainText("Twice a night");
  await told(page);
  expect(await topsOf(rows)).toEqual(before);
});

test.describe("in the open question", () => {
  // The question the user is in grows by what joins it, and moves the questions below it.
  test.use({ watchShifts: false });

  test(
    "a reply sent in the question list moves nothing but its own box",
    {
      tag: "@firefox",
    },
    async ({ page, serve }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const served = await serveExample(serve, "developer/quick-questions");
      await openPage(page, served.url);
      const list = page.locator("#questions");
      const rows = list.getByRole("listitem");
      const row = rows.filter({ hasText: "are those three still being fed?" });
      await row.getByRole("button", { name: "Reply" }).click();
      const reply = textField(row, { name: "Reply", exact: true });
      await expect(reply).toBeFocused();
      await writeField(reply, "since when?");

      const press = row.getByRole("button", { name: "Send" });
      const middle = async (part: Locator) => {
        const box = (await part.boundingBox())!;
        return box.y + box.height / 2;
      };
      expect(Math.abs((await middle(press)) - (await middle(reply)))).toBeLessThan(1);

      const question = row.getByText("are those three still being fed?");
      const stood = await middle(question);
      const said = await sendWritten(page, served, "since when?");
      expect(said.parent).toBe("qq-poles");
      await told(page);
      expect(await middle(question)).toBe(stood);
      appendAgentReply(served, "qq-poles", LONG);
      await expect(row).toContainText("Twice a night");
      await told(page);
      expect(await middle(question)).toBe(stood);

      await test.step("the reply key writes in the question the user is on", async () => {
        await page.keyboard.press("c");
        await expect(reply).toBeFocused();
        const next = await send(page, served, reply, "and at weekends?");
        expect(next.parent).toBe("qq-poles");
      });
    },
  );
});

test("stepping to a question shows it, however far its passage is", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  const served = await serveExample(serve, "developer/quick-questions");
  await openPage(page, served.url);
  const here = page.locator("#questions [data-question]:focus-within");
  for (const words of [
    "is the schema branch safe to merge first?",
    "are those three still being fed?",
    "why so slow?",
    "did anything get merged without a review?",
  ]) {
    await page.keyboard.press("t");
    await expect(here.getByText(words)).toBeInViewport({ ratio: 1 });
  }
});

test("the lunch chat keeps its box as a comment is taken back, and shows what is sent", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  const served = await serveExample(serve, "developer/lunch-chat");
  await openPage(page, served.url);
  const chat = page.locator("#chat");
  const reply = textField(chat, { name: "Reply", exact: true });
  const stream = chat.getByRole("list");
  await dragWords(page.locator("#at-beans td").last(), "Beans on");
  await page.keyboard.press("c");
  await page.keyboard.insertText("salted water?");
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  await expect(chat).toContainText("About");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(chat).not.toContainText("salted water?");
  await expect(reply).toBeVisible();

  const scrollUp = async () => {
    await stream.hover();
    await page.mouse.wheel(0, -1000);
    await expect(stream.getByRole("listitem").first()).toBeInViewport();
  };
  await scrollUp();
  appendAgentReply(served, "lc-main", "The butcher rang.");
  await chat.getByRole("button", { name: "New message below" }).click();
  await expect(chat.getByText("The butcher rang.")).toBeInViewport({ ratio: 1 });
  await expect(chat.getByRole("button", { name: "New message below" })).toBeHidden();
  await scrollUp();
  await send(page, served, reply, "and the wine?");
  await expect(chat.getByText("and the wine?")).toBeInViewport({ ratio: 1 });
});

test("the lunch chat carries a comment on a passage to its answer", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  const served = await serveExample(serve, "developer/lunch-chat");
  await openPage(page, served.url);
  const chat = page.locator("#chat");
  await dragWords(page.locator("#at-beans td").last(), "Beans on");
  await page.keyboard.press("c");
  await page.keyboard.insertText("salted water?");
  await sending(page, "the comment", () => page.keyboard.press("Enter"));
  await expect(chat.getByRole("listitem").last()).toContainText("salted water?");
  const comment = (await served.readEvents()).find(
    (event) => event["text"] === "salted water?",
  ) as unknown as { readonly id: string };

  appendAgentReply(served, comment.id, "Yes, and keep the lid off.");
  const answer = chat.getByText("Yes, and keep the lid off.");
  await expect(answer).toBeInViewport({ ratio: 1 });

  const reply = textField(chat, { name: "Reply", exact: true });
  const next = await send(page, served, reply, "how much salt?");
  expect(next.parent).toBe(comment.id);
  await chat.getByRole("button", { name: "Back to the chat" }).click();
  const last = await send(page, served, reply, "thanks");
  expect(last.parent).toBe("lc-main");
});
