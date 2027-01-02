/** The example whose own widget draws its page's threads, as one chat: where its box
 *  writes, and what it shows as messages come and go. */
import type { Locator, Page } from "playwright/test";
import { appendAgentReply, textField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import type { ServedPage } from "../../harness/serve.ts";
import { openPage, sending, told } from "../../harness/waits.ts";
import { dragWords } from "../send-placement/helpers.ts";

/** Write `words` in `box`, send them, and return the message the log holds for them. */
async function send(page: Page, served: ServedPage, box: Locator, words: string) {
  await writeField(box, words);
  await sending(page, words, () => page.keyboard.press("Enter"));
  const said = (await served.readEvents()).find((event) => event["text"] === words);
  return said as unknown as { readonly id: string; readonly parent?: string };
}

test("the lunch chat keeps its box as a comment is taken back, and shows what is sent", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  const served = await serve.authored("lunch-chat");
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
  await appendAgentReply(served, "lc-main", "The butcher rang.");
  await chat.getByRole("button", { name: "New message below" }).click();
  await expect(chat.getByText("The butcher rang.")).toBeInViewport({ ratio: 1 });
  await expect(chat.getByRole("button", { name: "New message below" })).toBeHidden();
  await scrollUp();
  await send(page, served, reply, "and the wine?");
  await expect(chat.getByText("and the wine?")).toBeInViewport({ ratio: 1 });
  await expect(reply).toBeFocused();
});

test("the lunch chat carries a comment on a passage to its answer", async ({
  page,
  serve,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  const served = await serve.authored("lunch-chat");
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

  await appendAgentReply(served, comment.id, "Yes, and keep the lid off.");
  const answer = chat.getByText("Yes, and keep the lid off.");
  await expect(answer).toBeInViewport({ ratio: 1 });

  const reply = textField(chat, { name: "Reply", exact: true });
  const next = await send(page, served, reply, "how much salt?");
  expect(next.parent).toBe(comment.id);
  await chat.getByRole("button", { name: "Back to the chat" }).click();
  const last = await send(page, served, reply, "thanks");
  expect(last.parent).toBe("lc-main");
});

test("a message arriving in the chat waits for the press on a button to end", async ({
  page,
  serve,
}) => {
  const served = await serve.authored("lunch-chat");
  await openPage(page, served.url);
  const chat = page.locator("#chat");
  await chat.getByRole("listitem").last().hover();
  const react = chat.getByRole("button", { name: "Add reaction" }).last();
  await react.hover();
  await page.mouse.down();
  await appendAgentReply(served, "lc-main", "The butcher rang.");
  await told(page);
  await expect(chat.getByText("The butcher rang.")).toHaveCount(0);
  await page.mouse.up();
  await expect(chat.getByText("The butcher rang.")).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "👍" }).first()).toBeVisible();
});
