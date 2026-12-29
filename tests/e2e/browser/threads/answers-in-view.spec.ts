/** An answer to the user's own message arrives where they can read it: in the page clear
 *  of Leaf's toolbar, and in the floating panel within its view. */
import type { Locator, Page } from "playwright/test";
import {
  appendAgentReply,
  pageComment,
  selectionField,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { LONG_PAGE, type ServedPage } from "../../harness/serve.ts";
import {
  openPage,
  panelSettled,
  rendered,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import { clearOfThePanel } from "../drafts/helpers.ts";
import { wheelStep } from "../margin/helpers.ts";
import { byEvent, longDiffThread } from "./support.ts";

test.use({ viewport: { width: 1280, height: 800 } });

const PARAGRAPH = "The soil near the fence stays damp well into spring. ".repeat(6);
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
  ["a reply", ["@webkit"]],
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

      await appendAgentReply(served, id, lines(8), { responds: id });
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
  await appendAgentReply(served, root, lines(80), { responds: root });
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
  await appendAgentReply(served, root, lines(8), { responds: root });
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
  await appendAgentReply(served, root, lines(8), { responds: root });
  await told(page);
  await expect(thread.getByText("Point 8 of the answer.")).toBeInViewport();
  await rendered(page);
  expect(await scrollTop(page)).toBe(before);
});

const PHONE = { width: 390, height: 844 };
const VIEW = ".lf-fp-view";

/** Send `words` from the box the caret stands in, and settle the panel on its thread. */
async function sends(page: Page, box: Locator, words: string) {
  await writeField(box, words);
  await sending(page, "the message", () => page.keyboard.press("ControlOrMeta+Enter"));
  await panelSettled(page, true, "thread");
}

/** Send a first comment that opens its thread in the panel: on a phone about words midway
 *  down the window, and in a wide window about the page. Returns the thread's id. */
async function commentInPanel(page: Page, served: ServedPage, phone: boolean) {
  let box: Locator;
  if (phone) {
    await page.setViewportSize(PHONE);
    await openPage(page, served.url);
    await page.locator("#p20").evaluate((node) => {
      scrollBy(0, node.getBoundingClientRect().top - innerHeight / 2 + 40);
      const words = node.firstChild!;
      getSelection()!.setBaseAndExtent(words, 0, words, "Paragraph 20.".length);
    });
    await selectionField(page).click();
    box = page.locator(".lf-anchored-comment-box leaf-text");
  } else {
    await openPage(page, served.url);
    box = await pageComment(page);
  }
  await sends(page, box, "Is this one right?");
  const sent = (await served.readEvents()).findLast(({ kind }) => kind === "comment")!;
  return sent.id as string;
}

/** Answer `id` in `count` lines. Returns how far the answer's head stands below the top of
 *  the panel's view, and its foot above the view's. */
async function answered(page: Page, served: ServedPage, id: string, count: number) {
  const { id: answer } = await appendAgentReply(served, id, lines(count), {
    responds: id,
  });
  await told(page);
  await panelSettled(page, true, "thread");
  return byEvent(page.locator(VIEW), answer).evaluate((node, selector) => {
    const view = node.closest(selector)!.getBoundingClientRect();
    const { top, bottom } = node.getBoundingClientRect();
    return { head: Math.round(top - view.top), foot: Math.round(view.bottom - bottom) };
  }, VIEW);
}

for (const phone of [true, false])
  test(
    `an answer in the panel shows whole, or from its beginning, ${phone ? "on a phone" : "in a wide window"}`,
    { tag: ["@webkit"] },
    async ({ page, serve }) => {
      const served = await serve(LONG_PAGE);
      const id = await commentInPanel(page, served, phone);
      if (phone) {
        // It fits the view alone, though not under the quotation and the question.
        const whole = await answered(page, served, id, 10);
        expect(whole.head).toBeGreaterThanOrEqual(0);
        expect(whole.foot).toBeGreaterThanOrEqual(0);
        await sends(page, page.locator(".lf-fp-field leaf-text"), "And the next one?");
      }
      const long = await answered(page, served, id, 60);
      expect(long.foot).toBeLessThan(0);
      expect(long.head).toBeGreaterThanOrEqual(0);
      expect(long.head).toBeLessThan(24);
    },
  );

test(
  "an answer in the panel moves nothing once the user has scrolled its thread",
  { tag: ["@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(LONG_PAGE);
    const id = await commentInPanel(page, served, true);
    await answered(page, served, id, 30);
    await sends(page, page.locator(".lf-fp-field leaf-text"), "And the next one?");
    const view = page.locator(VIEW);
    const scrolled = () => view.evaluate(({ scrollTop }) => scrollTop);
    const sent = await scrolled();
    await view.hover();
    await page.mouse.wheel(0, -120);
    await expect.poll(scrolled).toBeLessThan(sent);
    await scrollSettled(page, VIEW);
    const before = await scrolled();
    await answered(page, served, id, 6);
    expect(await scrolled()).toBe(before);
  },
);
