/** An answer to the user's own message in a thread drawn in the page arrives where they
 *  can read it, clear of Leaf's toolbar. */
import type { Locator, Page } from "playwright/test";
import { writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  openPage,
  rendered,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { clearOfThePanel } from "../drafts/helpers.ts";
import { wheelStep } from "../margin/helpers.ts";
import { appendAgentReply, longDiffThread } from "./support.ts";

test.use({ viewport: { width: 1280, height: 800 } });

const PARAGRAPH = "The soil near the fence stays damp well into spring. ".repeat(6);
const top = async (locator: Locator) => (await locator.boundingBox())!.y;
const scrollTop = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollTop);
const DIFF_LINE = 'lf-diff [data-line-type="change-addition"]';
const lines = (count: number) =>
  Array.from({ length: count }, (_, n) => `- Point ${n + 1} of the answer.`).join("\n");

/** Scroll until the foot of `node` stands `above` pixels over the toolbar. */
async function footOverToolbar(page: Page, node: Locator, above: number) {
  await node.evaluate((el, gap) => {
    const bar = document.querySelector(".lf-fp-card")!.getBoundingClientRect();
    document.scrollingElement!.scrollBy({
      top: el.getBoundingClientRect().bottom - bar.top + gap,
      behavior: "instant",
    });
  }, above);
  await scrollSettled(page);
  await rendered(page);
}

const LEAD = Array.from({ length: 12 }, () => `<p>${PARAGRAPH}</p>`).join("");

for (const [sent, tag] of [
  ["a reply", ["@firefox", "@webkit"]],
  ["a first comment", []],
] as const)
  test(
    `an answer to ${sent} on a diff line leaves the thread's foot clear of the toolbar`,
    { tag: [...tag] },
    async ({ page, serve }) => {
      const { served, root } = await longDiffThread(serve, LEAD);
      await openPage(page, served.url);
      let id = root;
      if (sent === "a reply") {
        const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
        const box = thread.locator(".lf-thread-reply leaf-text");
        await box.scrollIntoViewIfNeeded();
        await writeField(box, "Why this value?");
        await footOverToolbar(page, thread, 60);
      } else {
        const line = page.getByText("line 6", { exact: true });
        await line.scrollIntoViewIfNeeded();
        await line.hover();
        await page
          .getByRole("button", {
            name: "Comment on app.py · old and new line 6 6",
            exact: true,
          })
          .click();
        const box = page.locator("lf-diff .lf-response-control:focus");
        await writeField(box, "Why this line?");
        await footOverToolbar(page, box, 90);
      }
      await sending(page, "the message", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      if (sent !== "a reply")
        id = (await served.readEvents()).findLast(({ kind }) => kind === "comment")!
          .id as string;
      const thread = page.locator(`.lf-page-thread[data-lf-thread="${id}"]`);
      await expect(thread).toBeFocused();

      appendAgentReply(served, id, lines(8), { responds: id });
      await told(page);
      await expect(thread.getByText("Point 8 of the answer.")).toBeVisible();
      await rendered(page);
      expect(await clearOfThePanel(page, thread.locator(".lf-thread-reply"))).toBe(
        true,
      );
      const line =
        sent === "a reply"
          ? page.locator(DIFF_LINE).first()
          : page.getByText("line 6", { exact: true });
      await expect(line).toBeInViewport();
      await expect(thread).toBeFocused();
    },
  );

test("an answer longer than the window starts in view", async ({ page, serve }) => {
  const { served, root } = await longDiffThread(serve, LEAD);
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  await writeField(thread.locator(".lf-thread-reply leaf-text"), "Why this value?");
  await footOverToolbar(page, thread, 10);
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  appendAgentReply(served, root, lines(80), { responds: root });
  await told(page);
  await expect(thread.getByText("Point 80 of the answer.")).toBeVisible();
  await rendered(page);
  const answer = thread.locator(".lf-msg").last();
  await expect(answer.getByText("Point 1 of", { exact: false })).toBeInViewport();
  await expect(answer.getByText("Point 12 of", { exact: false })).toBeInViewport();
});

test("an answer moves nothing once the user has scrolled since they sent", async ({
  page,
  serve,
}) => {
  const { served, root } = await longDiffThread(serve, LEAD);
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  await writeField(thread.locator(".lf-thread-reply leaf-text"), "Why this value?");
  await footOverToolbar(page, thread, 60);
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  await page.mouse.move(400, 300);
  await wheelStep(page, -40);
  await scrollSettled(page);
  await rendered(page);
  const before = await scrollTop(page);
  appendAgentReply(served, root, lines(8), { responds: root });
  await told(page);
  await expect(thread.getByText("Point 8 of the answer.")).toBeAttached();
  await rendered(page);
  expect(await scrollTop(page)).toBe(before);
});

test("an answer with room for it moves only what follows it", async ({
  page,
  serve,
}) => {
  const { served, root } = await longDiffThread(serve, LEAD);
  await openPage(page, served.url);
  const thread = page.locator(`.lf-page-thread[data-lf-thread="${root}"]`);
  await writeField(thread.locator(".lf-thread-reply leaf-text"), "Why this value?");
  await footOverToolbar(page, thread, 400);
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  await rendered(page);
  const before = await scrollTop(page);
  appendAgentReply(served, root, lines(8), { responds: root });
  await told(page);
  await expect(thread.getByText("Point 8 of the answer.")).toBeInViewport();
  await rendered(page);
  expect(await scrollTop(page)).toBe(before);
});
