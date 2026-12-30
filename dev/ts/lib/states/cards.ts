/**
 * State drivers for margin cards, thread previews, anchored comment boxes,
 * seat threads, proxy notes, and margin marks.
 */
import fs from "node:fs";
import path from "node:path";
import { DateTime } from "effect";
import type * as Playwright from "playwright-core";
import {
  loadPage,
  scrollSettled,
  settle,
  textField,
  unfoldRow,
  waitUntilReady,
} from "../browser.ts";
import { decodeDeliveryJsonSync } from "../delivery-json.ts";
import type { DriveContext } from "../visits.ts";
import {
  agentAtWork,
  answerTheTurn,
  asAgent,
  assertPresent,
  BACKUPS_PASSAGE,
  clockAt,
  commentOn,
  errorAbout,
  focusNoteOf,
  focusProxy,
  focusVisualProxy,
  goToQuestions,
  heldNews,
  keyboardModality,
  LONG_DRAFT,
  longReply,
  MARGIN_SUGGESTION,
  openCard,
  pasteScreenshot,
  restPastDwell,
  RESYNC_MARKER,
  summarizePlanBackups,
  THREAD,
  versionsMenu,
  wordLines,
} from "./helpers.ts";

export async function cardByPointer(page: Playwright.Page): Promise<void> {
  await openCard(page, page.locator(".lf-margin-marker").first());
}

export async function controlPreview(page: Playwright.Page): Promise<void> {
  await cardByPointer(page);
  await page.locator(".lf-margin-preview .lf-resolve").hover();
  await restPastDwell(page);
  await settle(page);
}

export async function threadPreview(page: Playwright.Page): Promise<void> {
  const line = (await wordLines(page, BACKUPS_PASSAGE))[0]!;
  await page.mouse.move(line.left - 20, line.top - 20);
  await page.mouse.move(line.left + 10, line.top + line.height / 2, { steps: 3 });
  await restPastDwell(page);
}

export async function passageReaction(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const lines = await wordLines(page, "asks each to delete it");
  const first = lines[0]!;
  const last = lines.at(-1)!;
  await page.mouse.move(first.left + 1, first.top + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.right - 1, last.top + last.height / 2, { steps: 8 });
  await page.mouse.up();
  await ctx.expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await page.keyboard.press("e");
  await page.keyboard.press("1");
  await page.waitForFunction(() =>
    [...(CSS.highlights.get("lf-mark") ?? [])].some((range) =>
      String(range).includes("asks each"),
    ),
  );
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);
  await wordLines(page, BACKUPS_PASSAGE);
  await settle(page);
}

export async function agePreview(page: Playwright.Page): Promise<void> {
  await cardByPointer(page);
  const age = page.locator(".lf-margin-preview .lf-msg-head time").first();
  const box = assertPresent(await age.boundingBox(), "the card shows no age");
  await page.mouse.move(box.x - 30, box.y + box.height + 30);
  await age.hover();
  await restPastDwell(page);
}

export async function linkPreview(page: Playwright.Page): Promise<void> {
  await page.locator("#bg-link-previews").evaluate((el) => {
    el.scrollIntoView({ block: "start", behavior: "instant" });
  });
  await scrollSettled(page);
  await page.locator("#bg-link-table").hover();
  await restPastDwell(page);
}

export async function marginReactionChoices(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const row = page.locator(MARGIN_SUGGESTION);
  await row.locator('[data-lf-margin-entry-key="accept"]').focus();
  await page.keyboard.press("e");
  await ctx
    .expect(row.locator('[data-lf-margin-entry-owner="responses"]:visible'))
    .toHaveCount(6);
  await settle(page);
}

export async function marginReactionMark(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await marginReactionChoices(page, ctx);
  const row = page.locator(MARGIN_SUGGESTION);
  await row.locator('[data-lf-margin-entry-owner="responses"]:visible').first().click();
  await ctx
    .expect(row.locator('.lf-margin-marker[data-lf-kinds~="comment"]'))
    .toHaveCount(1);
  await page.mouse.move(0, 0);
  await settle(page);
}

export async function summaryCard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await summarizePlanBackups(ctx);
  await waitUntilReady(page, await ctx.requireServed().client.state(), {
    through: "state",
  });
  await openCard(
    page,
    page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker'),
  );
  await page.mouse.move(0, 0);
}

export async function summaryCardOpened(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await summaryCard(page, ctx);
  await page.locator(".lf-margin-preview .lf-summary-expand").click();
  await settle(page);
  await page.mouse.move(0, 0);
}

export async function rewrittenQuoteCard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const served = ctx.requireServed();
  const source = path.join(served.directory, "index.html");
  fs.writeFileSync(
    source,
    fs
      .readFileSync(source, "utf8")
      .replace(
        "Each backup keeps a copy for 35 days.",
        "Backups expire after 35 days.",
      ),
    "utf8",
  );
  await asAgent(ctx, "page", "publish", ["--text", "Reworded how long backups last"]);
  await waitUntilReady(page, await served.client.state());
  await openCard(
    page,
    page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker'),
  );
  await page.mouse.move(0, 0);
}

export async function threadByMarker(page: Playwright.Page): Promise<void> {
  const marker = page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker');
  await marker.evaluate((m) => {
    scrollBy(0, m.getBoundingClientRect().top - innerHeight / 3);
  });
  await settle(page);
  await marker.click();
  await page.waitForFunction(
    (sel: string) => Boolean(document.activeElement?.closest(sel)),
    THREAD,
  );
  await page.mouse.move(0, 0);
}

export async function cardNextUnread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await longReply(ctx, "7b3e0a41");
  await waitUntilReady(page, await ctx.requireServed().client.state());
  await openCard(page, page.locator(RESYNC_MARKER));
  await settle(page);
}

const ownTurnInCard = async (
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<readonly [Playwright.Locator, number]> => {
  await cardNextUnread(page, ctx);
  const card = page.locator(".lf-margin-preview");
  const messages = card.locator(".lf-msg");
  const sent = (await messages.count()) + 1;
  await textField(card, "Reply", { exact: true }).click();
  await page.keyboard.insertText("And over the weekend?");
  await page.keyboard.press("ControlOrMeta+Enter");
  await ctx.expect(messages).toHaveCount(sent);
  await settle(page);
  return [messages, sent] as const;
};

export async function cardNewReply(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const [messages, sent] = await ownTurnInCard(page, ctx);
  await page.locator(".lf-margin-preview .lf-thread-transcript").hover();
  await page.mouse.wheel(0, -3000);
  await page.waitForFunction(
    () =>
      (document.querySelector(".lf-margin-preview .lf-thread-transcript")?.scrollTop ??
        Infinity) < 1000,
  );
  await scrollSettled(page, ".lf-margin-preview .lf-thread-transcript");
  await answerTheTurn(ctx);
  await ctx.expect(messages).toHaveCount(sent + 1);
  await settle(page);
}

export async function cardClusterResolved(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const client = ctx.requireServed().client;
  for (const word of ["First", "Second", "Third"]) {
    await client.post({
      kind: "comment",
      attempt: `stills-cluster-${word}`,
      text: `${word}: worth a second look.`,
      anchor: { element: "plan-current" },
    });
  }
  await waitUntilReady(page, await client.state(), { through: "state" });
  await openCard(
    page,
    page.locator('[data-lf-margin-for="plan-current"] .lf-margin-marker'),
  );
  const card = page.locator(".lf-margin-preview");
  await card.getByRole("button", { name: "Next thread" }).click();
  await ctx.expect(card.locator(".lf-margin-preview-position")).toHaveText("2/3");
  await card.getByRole("button", { name: "Resolve thread", exact: true }).click();
  await ctx.expect(card.locator(".lf-margin-preview-position")).toHaveText(/^\d\/2$/);
  await settle(page);
}

export async function cardNextUnreadCluster(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const client = ctx.requireServed().client;
  await client.post({
    kind: "comment",
    attempt: "stills-resync-second",
    text: "And does the resend keep their order?",
    anchor: {
      element: "off-t-resync",
      quote: "One reconnect in about 40",
      suffix: ". Nothing is lost — the ",
    },
  });
  await waitUntilReady(page, await client.state(), { through: "state" });
  await cardNextUnread(page, ctx);
}

export async function cardRewriteAtFoot(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ownTurnInCard(page, ctx);
  const card = page.locator(".lf-margin-preview");
  await textField(card, "Reply", { exact: true }).click();
  await page.keyboard.press("ArrowUp");
  await ctx.expect(card.locator(".lf-msg-editor leaf-text")).toBeFocused();
  await settle(page);
}

export async function cardAnswerAtCap(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const [messages, sent] = await ownTurnInCard(page, ctx);
  await answerTheTurn(ctx);
  await ctx.expect(messages).toHaveCount(sent + 1);
  await settle(page);
}

export async function cardByKeyboard(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("t");
  await page.waitForFunction(
    (sel: string) => Boolean(document.activeElement?.closest(sel)),
    THREAD,
  );
}

export async function cardMoreRoom(page: Playwright.Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 480 });
  await settle(page);
  await cardByPointer(page);
  await settle(page);
  await page.setViewportSize({ width: 1440, height: 600 });
}

export async function cardReplyEmpty(page: Playwright.Page): Promise<void> {
  await cardByKeyboard(page);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    Boolean(document.activeElement?.matches(".lf-margin-preview leaf-text")),
  );
}

export async function cardRewriteEmpty(page: Playwright.Page): Promise<void> {
  await cardReplyEmpty(page);
  await page.keyboard.press("ArrowUp");
  await page.waitForFunction(() =>
    Boolean(
      document.activeElement?.closest(".lf-msg") &&
      !document.activeElement.closest(".lf-thread-reply"),
    ),
  );
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
}

const waitForAriaDetails = (page: Playwright.Page, id: string) =>
  page.waitForFunction(
    (targetId: string) =>
      Boolean(document.getElementById(targetId)?.ariaDetailsElements?.length),
    id,
  );

export async function proxyNoteParagraph(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commentOn(ctx, "pr-approval-premise");
  await waitForAriaDetails(page, "pr-approval-premise");
  await focusProxy(page, () => focusNoteOf(page, "pr-approval-premise"));
}

export async function proxyNoteRow(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commentOn(ctx, "pr-focus-latency");
  await waitForAriaDetails(page, "pr-focus-latency");
  await focusProxy(page, () => focusNoteOf(page, "pr-focus-latency"));
}

export async function proxyNoteOwnAnnotations(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commentOn(ctx, "rollout-plan");
  await waitForAriaDetails(page, "rollout-plan");
  await focusProxy(page, () => focusNoteOf(page, "rollout-plan"));
}

export async function proxyDrawing(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Selecting a row" }).click();
  await focusProxy(page, () => focusVisualProxy(page, "PreparedDiff", true));
}

export async function proxyPart(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Selecting a row" }).click();
  await focusProxy(page, () => focusVisualProxy(page, "PreparedDiff"));
}

export async function proxyGloss(page: Playwright.Page): Promise<void> {
  await focusProxy(page, () =>
    page.evaluate(() => {
      document.querySelector<HTMLElement>("#pr-focus-safety .lf-gloss-mark")?.focus();
    }),
  );
}

export async function cardReply(page: Playwright.Page): Promise<void> {
  await cardReplyEmpty(page);
  await page.keyboard.insertText(
    "A reply being drafted, long enough to wrap onto a line",
  );
}

export async function cardReplyPhoto(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReply(page);
  await pasteScreenshot(
    page,
    ctx,
    page.locator(".lf-margin-preview .lf-thread-reply leaf-text"),
  );
}

export async function cardAging(page: Playwright.Page): Promise<void> {
  await cardReply(page);
  const timestamp = assertPresent(
    await page.locator(".lf-margin-preview time").first().getAttribute("datetime"),
  );
  const parsed = DateTime.makeUnsafe(timestamp);
  for (const seconds of [30, 60]) {
    await clockAt(page, DateTime.add(parsed, { seconds }));
  }
}

export async function cardReplyLarge(page: Playwright.Page): Promise<void> {
  await cardReply(page);
  const lines = Array.from({ length: 40 }, (_, n) => `Reply line ${n}`).join("\n");
  await page.keyboard.insertText(`\n${lines}`);
}

export async function cardReplyNarrowed(page: Playwright.Page): Promise<void> {
  await cardReply(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
}

export async function cardReplyHidden(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReply(page);
  const served = ctx.requireServed();
  const source = path.join(served.directory, "index.html");
  fs.writeFileSync(
    source,
    fs
      .readFileSync(source, "utf8")
      .replace('<li id="plan-stop">', '<li id="plan-stop" hidden>'),
    "utf8",
  );
  await asAgent(ctx, "page", "publish", ["--text", "Hid the stop step"]);
  await waitUntilReady(page, await served.client.state());
  await settle(page);
}

export async function cardReplyHiddenResumed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReplyHidden(page, ctx);
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await page.waitForFunction(() =>
    Boolean(
      document.activeElement?.matches(
        ".lf-page-thread leaf-text, .lf-fp-field leaf-text",
      ),
    ),
  );
  await settle(page);
}

export async function cardReplyResolved(page: Playwright.Page): Promise<void> {
  await cardReply(page);
  await page
    .locator(".lf-margin-preview")
    .getByRole("button", { name: "Resolve thread", exact: true })
    .click();
}

export async function sectionRingByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "create", [
    "--title",
    "Implementation order",
    "--element",
    "plan-implementation",
    "--text",
    "Is this order right?",
  ]);
  const marker = page.locator(
    '[data-lf-margin-for="plan-implementation"] .lf-margin-marker',
  );
  await marker.waitFor();
  await keyboardModality(page);
  await page.evaluate(() => {
    location.hash = "plan-implementation";
  });
  const section = page.locator("#plan-implementation");
  await ctx.expect(section).toBeFocused();
  await ctx.expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeVisible();
  await page.keyboard.press("r");
  await ctx.expect(marker).toHaveCount(0);
  await ctx.expect(section).toBeFocused();
}

export async function cardReplyResolvedElsewhere(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReply(page);
  const card = page.locator(".lf-margin-preview .lf-page-thread");
  const root = assertPresent(await card.getAttribute("data-lf-thread"));
  await asAgent(ctx, "thread", "resolve", [root]);
  await ctx.expect(card.locator(".lf-reopen")).toBeVisible();
}

export async function cardHeldNews(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openCard(
    page,
    page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker'),
  );
  await heldNews(page, ctx, page.locator(".lf-margin-preview .lf-page-thread"));
}

export async function cardHeldStep(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openCard(
    page,
    page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker'),
  );
  const thread = page.locator(".lf-margin-preview .lf-page-thread");
  await textField(thread, "Reply", { exact: true }).click();
  await page.keyboard.insertText("Drafting a reply while the agent works");
  const root = assertPresent(await thread.getAttribute("data-lf-thread"));
  await asAgent(ctx, "thread", "reply", [
    root,
    "--progress",
    "--text",
    "Checking the restore script.",
  ]);
  const state = await ctx.requireServed().client.state();
  await waitUntilReady(page, state, { through: "state" });
}

export async function cardOwnTask(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openCard(
    page,
    page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker'),
  );
  const thread = page.locator(".lf-margin-preview .lf-page-thread");
  const root = assertPresent(await thread.getAttribute("data-lf-thread"));
  await asAgent(ctx, "thread", "reply", [
    root,
    "--task",
    "Rerun the stop check on staging",
    "--text",
    "I'll rerun the stop check on staging and post what it finds.",
  ]);
  await ctx.expect(thread.locator(".lf-msg-leaves")).toBeVisible();
}

export async function cardAfterInterjection(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardHeldStep(page, ctx);
  const card = page.locator(".lf-margin-preview");
  await textField(card, "Reply", { exact: true }).press("Enter");
  const reply = card
    .locator(".lf-msg", { hasText: "Drafting a reply while the agent works" })
    .last();
  await ctx.expect(reply).toBeVisible();
  await ctx.expect(reply).not.toHaveAttribute("aria-busy", "true");
  await settle(page);
  const served = ctx.requireServed();
  const delivery = decodeDeliveryJsonSync(await ctx.leaf(["wait", served.directory]));
  const sent = await reply.getAttribute("data-lf-event");
  const reference = assertPresent(
    delivery.batches.flatMap((b) => b.events).find((ev) => ev.id === sent)?.answer?.ref,
    "missing answer ref for interjection reply",
  );
  await ctx.leaf(["delivery", "ack", delivery.id]);
  await ctx.leaf([
    "thread",
    "reply",
    reference,
    "--done",
    "--text",
    "The answer continues with the detail requested in the interjection. ".repeat(5),
  ]);
  await ctx
    .expect(card.locator(".lf-msg", { hasText: "The answer continues" }).last())
    .toBeVisible();
}

export async function seatHeldNews(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "create", [
    "--title",
    "First worker",
    "--element",
    "goal-parser",
    "--text",
    "Which worker first?",
  ]);
  await loadPage(page, ctx.requireServed().address);
  const thread = page.locator("#goal-parser .lf-page-thread");
  await thread.scrollIntoViewIfNeeded();
  await heldNews(page, ctx, thread, { drafting: false });
}

export async function seatCommentBox(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "create", [
    "--title",
    "First worker",
    "--element",
    "goal-parser",
    "--text",
    "Which worker first?",
  ]);
  await loadPage(page, ctx.requireServed().address);
  const goal = page.locator("#goal-parser");
  const control = goal.locator(".atlas-task-comment");
  await control.scrollIntoViewIfNeeded();
  await control.click();
  const box = goal.locator(".atlas-task-threads .lf-response-control");
  await ctx.expect(box).toBeFocused();
  await page.keyboard.insertText(LONG_DRAFT);
  await page.mouse.move(0, 0);
}

export async function anchoredCommentBoxResting(page: Playwright.Page): Promise<void> {
  // Under a finger a selection is offered in the floating panel's field, which quotes it,
  // rather than raising a field beside it. It arrives on a later frame, so the pointer
  // decides, not whether it is there yet.
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  if (coarse) await unfoldRow(page);
  const box = assertPresent(await page.locator("#triage-lede").boundingBox());
  const y = box.y + 10;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, y, { steps: 8 });
  await page.mouse.up();
  if (coarse) {
    await page.locator('.lf-fp-field leaf-text[data-lf-says="selection"]').click();
  }
}

export async function anchoredCommentBoxEmpty(page: Playwright.Page): Promise<void> {
  await anchoredCommentBoxResting(page);
  await page.locator(".lf-response-control").click();
  await page.locator(".lf-anchored-comment-box-draft leaf-text").focus();
}

export async function anchoredCommentBox(page: Playwright.Page): Promise<void> {
  await anchoredCommentBoxEmpty(page);
  await page.keyboard.insertText("A comment being drafted on the selected words");
}

export async function anchoredCommentBoxCaretMotion(
  page: Playwright.Page,
): Promise<void> {
  await anchoredCommentBoxEmpty(page);
  await settle(page);
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const motion = animate.apply(this, args);
      if (motion.timeline === document.timeline) {
        motion.pause();
        motion.currentTime = Number(motion.effect?.getTiming().duration) - 0.01;
      }
      return motion;
    };
  });
  await page.keyboard.insertText(
    "it's not really a feed as much as a list? I see a feed as",
  );
}

export async function anchoredCommentBoxSpace(page: Playwright.Page): Promise<void> {
  await anchoredCommentBox(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("this is a nice feature; is it in leaf, or you");
  await page.keyboard.press("Space");
}

export async function anchoredCommentBoxSendFocused(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBox(page);
  await keyboardModality(page);
  const send = page.locator(".lf-anchored-comment-box-draft .lf-compose-submit");
  await send.evaluate((node) => {
    node.focus({ focusVisible: true });
  });
  await ctx
    .expect(
      page.locator(".lf-anchored-comment-box-draft .lf-compose-submit:focus-visible"),
    )
    .toHaveCount(1);
}

export async function anchoredCommentBoxLong(page: Playwright.Page): Promise<void> {
  await anchoredCommentBox(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(LONG_DRAFT);
}

export async function anchoredCommentBoxError(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBoxLong(page);
  await errorAbout(page, ctx, ".lf-anchored-comment-box");
}

export async function anchoredCommentBoxScrolling(
  page: Playwright.Page,
): Promise<void> {
  await anchoredCommentBoxEmpty(page);
  await page.keyboard.insertText(`${LONG_DRAFT}\n\n`.repeat(8));
  await page.waitForFunction(() => {
    const field = document.querySelector(".lf-response-control");
    return field !== null && field.scrollHeight > field.clientHeight;
  });
  await page.locator(".lf-response-control").hover();
}

export async function anchoredCommentBoxSent(page: Playwright.Page): Promise<void> {
  await anchoredCommentBoxLong(page);
  if (await page.evaluate(() => matchMedia("(pointer: coarse)").matches)) {
    await page
      .locator(".lf-anchored-comment-box")
      .getByRole("button", { name: "Comment", exact: true })
      .tap();
  } else {
    await page.keyboard.press("Enter");
  }
  await page.locator(".lf-margin-preview").waitFor();
  await page.waitForFunction(
    () => !document.querySelector('.lf-margin-preview [aria-busy="true"]'),
  );
  await page.mouse.move(0, 0);
}

export async function anchoredCommentBoxSentZoomed(
  page: Playwright.Page,
): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1.1";
  });
  await page.locator("#plan-lede").click({ clickCount: 3 });
  await page.locator(".lf-response-control").click();
  await page.keyboard.insertText(
    "better; is there a way of shortening? or maybe we just remove it??",
  );
  await page.keyboard.press("Enter");
  await page.locator(".lf-margin-preview").waitFor();
  await page.waitForFunction(
    () => !document.querySelector('.lf-margin-preview [aria-busy="true"]'),
  );
  await page.mouse.move(0, 0);
}

export async function cardReplyLong(page: Playwright.Page): Promise<void> {
  await cardByKeyboard(page);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    Boolean(document.activeElement?.matches(".lf-margin-preview leaf-text")),
  );
  await page.keyboard.insertText(LONG_DRAFT);
}

export async function cardReplyError(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReplyLong(page);
  await errorAbout(page, ctx, ".lf-margin-preview .lf-thread-reply");
}

export async function planMarks(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await agentAtWork(page, ctx);
  await versionsMenu(page, ctx);
  await page.keyboard.press("v");
  await page.locator(".lf-change-bar").first().waitFor();
  await keyboardModality(page);
  await page.locator('[data-lf-margin-for="plan-status"] .lf-margin-marker').focus();
  await page.locator("#plan-top").evaluate((top) => {
    top.scrollIntoView({ block: "start", behavior: "instant" });
  });
  const box = assertPresent(await page.locator("#plan-result").boundingBox());
  await page.mouse.move(box.x + 60, box.y + box.height - 10);
  await page.keyboard.down("Alt");
  await page.waitForFunction(
    () =>
      document.getElementById("plan-result")?.hasAttribute("data-lf-aimed") ?? false,
  );
}

/** The agent at work on a question in a pane, whose edge bounds the bar's lane. */
export const paneAtWork = (page: Playwright.Page, ctx: DriveContext): Promise<void> =>
  agentAtWork(page, ctx, { element: "ar-canary-decision" });

export async function planMarksDraft(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await agentAtWork(page, ctx);
  const box = assertPresent(await page.locator("#plan-current").boundingBox());
  await page.mouse.move(box.x + 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, box.y + 10, { steps: 8 });
  await page.mouse.up();
  await page.locator(".lf-response-control").click();
  await page.keyboard.insertText("Say what this rests on");
}

export async function groupThreadMarkOpenDraft(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const mark = page.locator("#plan-shared > .lf-group-controls > .lf-group-comment");
  await mark.scrollIntoViewIfNeeded();
  await mark.click();
  const field = page.locator(".lf-response-control");
  await ctx.expect(field).toBeFocused();
  await page.keyboard.insertText("Check whether external editors keep read access.");
  await page.mouse.move(0, 0);
  await settle(page);
}

export async function groupThreadMarkPutAway(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await groupThreadMarkOpenDraft(page, ctx);
  await page.keyboard.press("Escape");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await ctx
    .expect(
      page.locator(
        "#plan-shared > .lf-group-controls > .lf-group-comment .lf-unread-dot[data-lf-drafts]",
      ),
    )
    .toBeVisible();
  await settle(page);
}

export async function elementThread(page: Playwright.Page): Promise<void> {
  await page.locator("#off-t-vendor").evaluate((el) => {
    el.scrollIntoView({ block: "center" });
  });
}

export async function shipTasks(page: Playwright.Page): Promise<void> {
  await page.locator("#off-readiness").evaluate((el) => {
    el.scrollIntoView({ block: "center" });
  });
}

export async function shipAnswered(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardByPointer(page);
  await page.locator(".lf-margin-preview:not([hidden]) .lf-done").click();
  await page.keyboard.press("Escape");
  await page.locator("#off-release-ship").click();
  await goToQuestions(page, ctx);
}

export async function cardMessageByKeyboard(page: Playwright.Page): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("q");
    await settle(page);
    if (
      await page.evaluate(() =>
        Boolean(document.activeElement?.matches(".lf-margin-preview .lf-msg")),
      )
    ) {
      return;
    }
  }
  throw new Error("Next question never reached a card's message");
}

export async function cardChoiceByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "create", [
    "--title",
    "Opening the pull request",
    "--element",
    "plan-context",
    "--text",
    "Shall I open the pull request?\n\n" +
      '<lf-options id="pr-open">\n' +
      '<lf-option id="pr-open-now" class="lf-recommended">Open it as it stands</lf-option>\n' +
      '<lf-option id="pr-open-hold">Hold it: I\'ll review the wording on the pull ' +
      "request first</lf-option>\n" +
      "</lf-options>",
  ]);
  await page.reload();
  await waitUntilReady(page, await ctx.requireServed().client.state());
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("q");
    await settle(page);
    if (
      await page.evaluate(
        (sel: string) => Boolean(document.activeElement?.matches(sel)),
        `${THREAD} #pr-open`,
      )
    ) {
      return;
    }
  }
  throw new Error("Next question never reached the thread's option group");
}

export async function cardAskByKeyboard(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("q");
  await page.waitForFunction(
    (sel: string) => Boolean(document.activeElement?.matches(sel)),
    `${THREAD} [data-lf-in-question]`,
  );
  await settle(page);
}

export async function elementThreadOpen(page: Playwright.Page): Promise<void> {
  await openCard(
    page,
    page.locator('[data-lf-margin-for="off-t-vendor"] .lf-margin-marker'),
  );
}

export async function optionThreadOpen(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "create", [
    "--title",
    "Shipping with the workaround",
    "--element",
    "off-workaround-approve",
    "--text",
    "Ship it with the workaround?",
  ]);
  await loadPage(page, ctx.requireServed().address);
  await openCard(
    page,
    page.locator('[data-lf-margin-for="off-workaround-approve"] .lf-margin-marker'),
  );
}

export async function questionMarkerByKeyboard(page: Playwright.Page): Promise<void> {
  const marker = page.locator('.lf-margin-entry[data-lf-kinds="question"]').first();
  for (let i = 0; i < 400; i += 1) {
    await page.keyboard.press("Tab");
    if (await marker.evaluate((node) => node === document.activeElement)) {
      return;
    }
  }
  throw new Error("Tab did not reach the question's margin marker");
}

export async function askByKeyboard(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("q");
  await page.locator("[data-lf-in-question]").first().waitFor();
}

export async function cardGoTo(page: Playwright.Page): Promise<void> {
  await cardByPointer(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.waitForFunction(() => document.body.hasAttribute("data-lf-go-to-active"));
}
