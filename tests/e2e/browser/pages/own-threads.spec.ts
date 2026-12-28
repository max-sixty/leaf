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
  rows.evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().top),
  );

/** Send `words` from `box`, and return the message the log holds for them. */
async function send(
  page: Page,
  served: ServedPage,
  box: Locator,
  words: string,
) {
  await writeField(box, words);
  await sending(page, words, () => page.keyboard.press("Enter"));
  const said = (await served.readEvents()).find(
    (event) => event["text"] === words,
  );
  return said as unknown as { readonly id: string; readonly parent?: string };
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

  await test.step("the reply key opens the question the user is on", async () => {
    await page.keyboard.press("c");
    const reply = textField(row, { name: "Reply", exact: true });
    await expect(reply).toBeFocused();
    const said = await send(page, served, reply, "and at weekends?");
    expect(said.parent).toBe(asked.id);
    appendAgentReply(served, asked.id, "The same.");
    await expect(row).toContainText("The same.");
  });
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
  await expect(chat.getByRole("listitem").last()).toContainText(
    "salted water?",
  );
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
