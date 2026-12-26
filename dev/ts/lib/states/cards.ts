/**
 * State drivers for margin cards, thread previews, anchored comment boxes,
 * seat threads, proxy notes, and margin marks.
 */
import fs from "node:fs";
import path from "node:path";
import { DateTime } from "effect";
import type * as Playwright from "playwright-core";
import { asBrowserFn, textField } from "../browser.ts";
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
  focusProxy,
  goToQuestions,
  heldNews,
  keyboardModality,
  LONG_DRAFT,
  longReply,
  MARGIN_SUGGESTION,
  NOTE_OF,
  openCard,
  pasteScreenshot,
  PROXY_OF,
  restPastDwell,
  RESYNC_MARKER,
  summarizePlanBackups,
  THREAD,
  versionsMenu,
  wordLines,
} from "./helpers.ts";

export async function cardByPointer(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openCard(page, ctx, page.locator(".lf-margin-marker").first());
}

export async function controlPreview(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardByPointer(page, ctx);
  await page.locator(".lf-margin-preview .lf-resolve").hover();
  await restPastDwell(page, ctx);
  await ctx.settle();
}

export async function threadPreview(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const line = (await wordLines(page, ctx, BACKUPS_PASSAGE))[0]!;
  await page.mouse.move(line.left - 20, line.top - 20);
  await page.mouse.move(line.left + 10, line.top + line.height / 2, { steps: 3 });
  await restPastDwell(page, ctx);
}

export async function passageReaction(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const lines = await wordLines(page, ctx, "asks each to delete it");
  const first = lines[0]!;
  const last = lines.at(-1)!;
  await page.mouse.move(first.left + 1, first.top + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.right - 1, last.top + last.height / 2, { steps: 8 });
  await page.mouse.up();
  await ctx.expect(page.locator(".lf-anchored-comment-box")).toBeVisible();
  await page.keyboard.press("e");
  await page.keyboard.press("1");
  await page.waitForFunction(
    asBrowserFn(`() => [...(CSS.highlights.get('lf-mark') ?? [])]
      .some((range) => range.toString().includes('asks each'))`),
  );
  await page.keyboard.press("Escape");
  await page.mouse.move(0, 0);
  await wordLines(page, ctx, BACKUPS_PASSAGE);
  await ctx.settle();
}

export async function agePreview(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardByPointer(page, ctx);
  const age = page.locator(".lf-margin-preview .lf-msg-head time").first();
  const box = assertPresent(await age.boundingBox(), "the card shows no age");
  await page.mouse.move(box.x - 30, box.y + box.height + 30);
  await age.hover();
  await restPastDwell(page, ctx);
}

export async function linkPreview(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page
    .locator("#bg-link-previews")
    .evaluate(
      asBrowserFn("el => el.scrollIntoView({block: 'start', behavior: 'instant'})"),
    );
  await ctx.scrollSettled();
  await page.locator("#bg-link-table").hover();
  await restPastDwell(page, ctx);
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
  await ctx.settle();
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
  await ctx.settle();
}

export async function summaryCard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await summarizePlanBackups(ctx);
  await ctx.waitUntilReady(await ctx.requireServed().client.state(), {
    through: "state",
  });
  await openCard(
    page,
    ctx,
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
  await ctx.settle();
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
  await asAgent(ctx, "page", "stamp", ["--text", "Reworded how long backups last"]);
  await ctx.waitUntilReady(await served.client.state());
  await openCard(
    page,
    ctx,
    page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker'),
  );
  await page.mouse.move(0, 0);
}

export async function threadByMarker(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const marker = page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker');
  await marker.evaluate(
    asBrowserFn("m => scrollBy(0, m.getBoundingClientRect().top - innerHeight / 3)"),
  );
  await ctx.settle();
  await marker.click();
  await page.waitForFunction(
    asBrowserFn(`() => document.activeElement?.closest('${THREAD}')`),
  );
  await page.mouse.move(0, 0);
}

export async function cardNextUnread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await longReply(ctx, "7b3e0a41");
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await openCard(page, ctx, page.locator(RESYNC_MARKER));
  await ctx.settle();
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
  await ctx.settle();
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
    asBrowserFn(
      "() => document.querySelector('.lf-margin-preview .lf-thread-transcript').scrollTop < 1000",
    ),
  );
  await ctx.scrollSettled(".lf-margin-preview .lf-thread-transcript");
  await answerTheTurn(ctx);
  await ctx.expect(messages).toHaveCount(sent + 1);
  await ctx.settle();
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
  await ctx.waitUntilReady(await client.state(), { through: "state" });
  await openCard(
    page,
    ctx,
    page.locator('[data-lf-margin-for="plan-current"] .lf-margin-marker'),
  );
  const card = page.locator(".lf-margin-preview");
  await card.getByRole("button", { name: "Next thread" }).click();
  await ctx.expect(card.locator(".lf-margin-preview-position")).toHaveText("2/3");
  await card.getByRole("button", { name: "Resolve thread", exact: true }).click();
  await ctx.expect(card.locator(".lf-margin-preview-position")).toHaveText(/^\d\/2$/);
  await ctx.settle();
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
  await ctx.waitUntilReady(await client.state(), { through: "state" });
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
  await ctx.settle();
}

export async function cardAnswerAtCap(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const [messages, sent] = await ownTurnInCard(page, ctx);
  await answerTheTurn(ctx);
  await ctx.expect(messages).toHaveCount(sent + 1);
  await ctx.settle();
}

export async function cardByKeyboard(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("t");
  await page.waitForFunction(
    asBrowserFn(`() => document.activeElement?.closest('${THREAD}')`),
  );
}

export async function cardMoreRoom(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 480 });
  await ctx.settle();
  await cardByPointer(page, ctx);
  await ctx.settle();
  await page.setViewportSize({ width: 1440, height: 600 });
}

export async function cardReplyEmpty(page: Playwright.Page): Promise<void> {
  await cardByKeyboard(page);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.activeElement?.matches('.lf-margin-preview leaf-text')",
    ),
  );
}

export async function cardRewriteEmpty(page: Playwright.Page): Promise<void> {
  await cardReplyEmpty(page);
  await page.keyboard.press("ArrowUp");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.activeElement?.closest('.lf-msg') && !document.activeElement.closest('.lf-thread-reply')",
    ),
  );
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
}

export async function proxyNoteParagraph(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commentOn(ctx, "pr-approval-premise");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.getElementById('pr-approval-premise').ariaDetailsElements?.length",
    ),
  );
  await focusProxy(page, ctx, NOTE_OF, "pr-approval-premise");
}

export async function proxyNoteRow(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commentOn(ctx, "pr-focus-latency");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.getElementById('pr-focus-latency').ariaDetailsElements?.length",
    ),
  );
  await focusProxy(page, ctx, NOTE_OF, "pr-focus-latency");
}

export async function proxyNoteOwnAnnotations(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commentOn(ctx, "rollout-plan");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.getElementById('rollout-plan').ariaDetailsElements?.length",
    ),
  );
  await focusProxy(page, ctx, NOTE_OF, "rollout-plan");
}

export async function proxyDrawing(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.getByRole("tab", { name: "Selecting a row" }).click();
  await focusProxy(page, ctx, PROXY_OF, "PreparedDiff", "whole");
}

export async function proxyPart(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.getByRole("tab", { name: "Selecting a row" }).click();
  await focusProxy(page, ctx, PROXY_OF, "PreparedDiff");
}

export async function proxyGloss(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await focusProxy(
    page,
    ctx,
    "() => document.querySelector('#pr-focus-safety .lf-gloss-mark').focus()",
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

export async function cardAging(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReply(page);
  const timestamp = assertPresent(
    await page.locator(".lf-margin-preview time").first().getAttribute("datetime"),
  );
  const parsed = DateTime.makeUnsafe(timestamp);
  for (const seconds of [30, 60]) {
    await clockAt(page, ctx, DateTime.add(parsed, { seconds }));
  }
}

export async function cardReplyLarge(page: Playwright.Page): Promise<void> {
  await cardReply(page);
  const lines = Array.from({ length: 40 }, (_, n) => `Reply line ${n}`).join("\n");
  await page.keyboard.insertText(`\n${lines}`);
}

export async function cardReplyNarrowed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReply(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await ctx.settle();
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
  await asAgent(ctx, "page", "stamp", ["--text", "Hid the stop step"]);
  await ctx.waitUntilReady(await served.client.state());
  await ctx.settle();
}

export async function cardReplyHiddenResumed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardReplyHidden(page, ctx);
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.activeElement?.matches('.lf-page-thread leaf-text, .lf-fp-field leaf-text')",
    ),
  );
  await ctx.settle();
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
  await page.evaluate(asBrowserFn("() => { location.hash = 'plan-implementation'; }"));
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
    ctx,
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
    ctx,
    page.locator('[data-lf-margin-for="plan-backups"] .lf-margin-marker'),
  );
  const thread = page.locator(".lf-margin-preview .lf-page-thread");
  await textField(thread, "Reply", { exact: true }).click();
  await page.keyboard.insertText("Drafting a reply while the agent works");
  const root = assertPresent(await thread.getAttribute("data-lf-thread"));
  await asAgent(ctx, "thread", "reply", [
    root,
    "--ephemeral",
    "--text",
    "Checking the restore script.",
  ]);
  const state = await ctx.requireServed().client.state();
  await ctx.waitUntilReady(state, { through: "state" });
}

export async function cardOwnTask(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openCard(
    page,
    ctx,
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
  await ctx.settle();
  const served = ctx.requireServed();
  const delivery = JSON.parse(await ctx.leaf(["wait", served.directory])) as {
    readonly id: string;
    readonly batches: ReadonlyArray<{
      readonly events: ReadonlyArray<{
        readonly id: string;
        readonly answer?: { readonly ref: string };
      }>;
    }>;
  };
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
  await ctx.load(ctx.requireServed().address);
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
  await ctx.load(ctx.requireServed().address);
  const goal = page.locator("#goal-parser");
  const control = goal.locator(".atlas-task-comment");
  await control.scrollIntoViewIfNeeded();
  await control.click();
  const box = goal.locator(".atlas-task-threads .lf-response-control");
  await ctx.expect(box).toBeFocused();
  await page.keyboard.insertText(LONG_DRAFT);
  await page.mouse.move(0, 0);
}

export async function anchoredCommentBoxResting(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  // Under a finger a selection is offered in the floating panel's field, which quotes it,
  // rather than raising a field beside it. It arrives on a later frame, so the pointer
  // decides, not whether it is there yet.
  const coarse = await page.evaluate<boolean>(
    "matchMedia('(pointer: coarse)').matches",
  );
  if (coarse) await ctx.unfoldRow();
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

export async function anchoredCommentBoxEmpty(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBoxResting(page, ctx);
  await page.locator(".lf-response-control").click();
  await page.locator(".lf-anchored-comment-box-draft leaf-text").focus();
}

export async function anchoredCommentBox(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBoxEmpty(page, ctx);
  await page.keyboard.insertText("A comment being drafted on the selected words");
}

export async function anchoredCommentBoxCaretMotion(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBoxEmpty(page, ctx);
  await ctx.settle();
  await page.evaluate(
    asBrowserFn(`() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const motion = animate.apply(this, args);
      if (motion.timeline === document.timeline) {
        motion.pause();
        motion.currentTime = Number(motion.effect.getTiming().duration) - 0.01;
      }
      return motion;
    };
  }`),
  );
  await page.keyboard.insertText(
    "it's not really a feed as much as a list? I see a feed as",
  );
}

export async function anchoredCommentBoxSpace(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBox(page, ctx);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("this is a nice feature; is it in leaf, or you");
  await page.keyboard.press("Space");
}

export async function anchoredCommentBoxSendFocused(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBox(page, ctx);
  await keyboardModality(page);
  const send = page.locator(".lf-anchored-comment-box-draft .lf-compose-submit");
  await send.evaluate(asBrowserFn("node => node.focus({focusVisible: true})"));
  await ctx
    .expect(
      page.locator(".lf-anchored-comment-box-draft .lf-compose-submit:focus-visible"),
    )
    .toHaveCount(1);
}

export async function anchoredCommentBoxLong(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBox(page, ctx);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(LONG_DRAFT);
}

export async function anchoredCommentBoxError(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBoxLong(page, ctx);
  await errorAbout(page, ctx, ".lf-anchored-comment-box");
}

export async function anchoredCommentBoxScrolling(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBoxEmpty(page, ctx);
  await page.keyboard.insertText(`${LONG_DRAFT}\n\n`.repeat(8));
  await page.waitForFunction(
    asBrowserFn(`() => {
    const field = document.querySelector('.lf-response-control');
    return field.scrollHeight > field.clientHeight;
  }`),
  );
  await page.locator(".lf-response-control").hover();
}

export async function anchoredCommentBoxSent(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await anchoredCommentBoxLong(page, ctx);
  if (await page.evaluate<boolean>("matchMedia('(pointer: coarse)').matches")) {
    await page
      .locator(".lf-anchored-comment-box")
      .getByRole("button", { name: "Comment", exact: true })
      .tap();
  } else {
    await page.keyboard.press("Enter");
  }
  await page.locator(".lf-margin-preview").waitFor();
  await page.waitForFunction(
    asBrowserFn(
      `() => !document.querySelector('.lf-margin-preview [aria-busy="true"]')`,
    ),
  );
  await page.mouse.move(0, 0);
}

export async function anchoredCommentBoxSentZoomed(
  page: Playwright.Page,
): Promise<void> {
  await page.evaluate("document.documentElement.style.zoom = '1.1'");
  await page.locator("#plan-lede").click({ clickCount: 3 });
  await page.locator(".lf-response-control").click();
  await page.keyboard.insertText(
    "better; is there a way of shortening? or maybe we just remove it??",
  );
  await page.keyboard.press("Enter");
  await page.locator(".lf-margin-preview").waitFor();
  await page.waitForFunction(
    asBrowserFn(
      `() => !document.querySelector('.lf-margin-preview [aria-busy="true"]')`,
    ),
  );
  await page.mouse.move(0, 0);
}

export async function cardReplyLong(page: Playwright.Page): Promise<void> {
  await cardByKeyboard(page);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.activeElement?.matches('.lf-margin-preview leaf-text')",
    ),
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
  await page
    .locator("#plan-top")
    .evaluate(
      asBrowserFn("top => top.scrollIntoView({block: 'start', behavior: 'instant'})"),
    );
  const box = assertPresent(await page.locator("#plan-result").boundingBox());
  await page.mouse.move(box.x + 60, box.y + box.height - 10);
  await page.keyboard.down("Alt");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.getElementById('plan-result')?.hasAttribute('data-lf-aimed')",
    ),
  );
}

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

export async function elementThread(page: Playwright.Page): Promise<void> {
  await page
    .locator("#off-t-vendor")
    .evaluate(asBrowserFn("el => el.scrollIntoView({block: 'center'})"));
}

export async function shipTasks(page: Playwright.Page): Promise<void> {
  await page
    .locator("#off-readiness")
    .evaluate(asBrowserFn("el => el.scrollIntoView({block: 'center'})"));
}

export async function shipAnswered(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardByPointer(page, ctx);
  await page.locator(".lf-margin-preview:not([hidden]) .lf-done").click();
  await page.keyboard.press("Escape");
  await page.locator("#off-release-ship").click();
  await goToQuestions(page, ctx);
}

export async function cardMessageByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("q");
    await ctx.settle();
    if (
      await page.evaluate<boolean>(
        asBrowserFn(
          "() => document.activeElement?.matches('.lf-margin-preview .lf-msg')",
        ),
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
      '<lf-option id="pr-open-now" recommended>Open it as it stands</lf-option>\n' +
      '<lf-option id="pr-open-hold">Hold it: I\'ll review the wording on the pull ' +
      "request first</lf-option>\n" +
      "</lf-options>",
  ]);
  await page.reload();
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("q");
    await ctx.settle();
    if (
      await page.evaluate<boolean>(
        asBrowserFn(`() => document.activeElement?.matches('${THREAD} #pr-open')`),
      )
    ) {
      return;
    }
  }
  throw new Error("Next question never reached the thread's option group");
}

export async function cardAskByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.keyboard.press("q");
  await page.waitForFunction(
    asBrowserFn(
      `() => document.activeElement?.matches('${THREAD} [data-lf-question]')`,
    ),
  );
  await ctx.settle();
}

export async function elementThreadOpen(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openCard(
    page,
    ctx,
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
  await ctx.load(ctx.requireServed().address);
  await openCard(
    page,
    ctx,
    page.locator('[data-lf-margin-for="off-workaround-approve"] .lf-margin-marker'),
  );
}

export async function questionMarkerByKeyboard(page: Playwright.Page): Promise<void> {
  const marker = page.locator('.lf-margin-entry[data-lf-kinds="question"]').first();
  for (let i = 0; i < 400; i += 1) {
    await page.keyboard.press("Tab");
    if (await marker.evaluate(asBrowserFn("node => node === document.activeElement"))) {
      return;
    }
  }
  throw new Error("Tab did not reach the question's margin marker");
}

export async function askByKeyboard(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("q");
  await page.locator("[data-lf-question]").first().waitFor();
}

export async function cardGoTo(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardByPointer(page, ctx);
  await page.keyboard.press("Escape");
  await page.keyboard.press("g");
  await page.waitForFunction(
    asBrowserFn("() => document.body.hasAttribute('data-lf-go-to-active')"),
  );
}
