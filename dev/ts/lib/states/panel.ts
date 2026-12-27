/**
 * State drivers for the floating panel, menu, status/errors, threads, reactions,
 * questions, tasks, search, command reference, page map, go-to, versions, and capture.
 */
import fs from "node:fs";
import path from "node:path";
import type * as Playwright from "playwright-core";
import { EventRecord } from "../../../../server/records/events.ts";
import { asBrowserFn, PANEL, panelView } from "../browser.ts";
import { decodeDeliveryJson, decodeJson } from "../cli.ts";
import type { DriveContext } from "../visits.ts";
import {
  answerTheTurn,
  asAgent,
  ASKED_README,
  assertPresent,
  captureMenu,
  errorAbout,
  goToQuestions,
  keyboardModality,
  LONG_DRAFT,
  moreMenu,
  onItAged,
  openThread,
  pasteScreenshot,
  raisedErrorsInPage,
  restPastDwell,
  searchFor,
  summarizePlanBackups,
  threadsInPanelInPage,
  watched,
  withoutNews,
} from "./helpers.ts";

export { moreMenu, versionsMenu } from "./helpers.ts";

export async function pageCommentPhoto(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = page.locator(".lf-fp-field leaf-text");
  await field.click();
  await page.keyboard.insertText("Is this screenshot right?");
  await pasteScreenshot(page, ctx, field);
}

export async function pageCommentPhotoHover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await pageCommentPhoto(page, ctx);
  await page.locator(".lf-fp-field .lf-compose-media-open").hover();
  await restPastDwell(page, ctx);
}

export async function floatingThread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.run(threadsInPanelInPage.call("choose", page));
  await ctx.goToThreads();
  await page.locator('.lf-fp-thread[data-lf-key="7b3e0a41"]').click();
  await ctx.expect(page.locator(panelView("thread"))).toBeVisible();
}

export async function threadReplyPhoto(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await floatingThread(page, ctx);
  const field = page.locator(".lf-fp-field leaf-text");
  await field.click();
  await page.keyboard.insertText("Here is what I see");
  await pasteScreenshot(page, ctx, field);
}

export async function panelCornerHover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const box = assertPresent(await page.locator(".lf-fp-card").boundingBox());
  await page.mouse.move(box.x + 24, box.y + box.height - 8);
  await ctx.settle();
}

export async function panelOpenCornerHover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await floatingThread(page, ctx);
  await panelCornerHover(page, ctx);
}

export async function shareLink(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.evaluate(
    asBrowserFn(
      "() => { Clipboard.prototype.writeText = () => Promise.reject(new Error('refused')); }",
    ),
  );
  await ctx.openMenu();
  await page.locator('.lf-fp-item[data-lf-row="share"]').click();
  const about = page.getByRole("dialog", { name: "About this page", exact: true });
  const link = about.getByRole("button", { name: "Copy Link", exact: true });
  await about.locator(".lf-dialog-title").hover();
  await page.keyboard.press("Shift");
  await link.focus();
  await ctx.expect(link).toBeFocused();
}

export async function pageAbout(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.openMenu();
  await page.locator('.lf-fp-item[data-lf-row="about"]').click();
  await page.locator(".lf-about-dialog .lf-dialog-title").hover();
}

export async function panelIcon(page: Playwright.Page): Promise<void> {
  await keyboardModality(page);
  await page.locator(".lf-fp-icon").focus();
}

export async function panelStatusHover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator(".lf-fp-icon").hover();
  await restPastDwell(page, ctx);
}

export async function panelTabHover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.goToThreads();
  await page.locator(".lf-fp-tab", { hasText: "Questions" }).click();
  await page.locator(".lf-fp-tab", { hasText: "Threads" }).hover();
  await restPastDwell(page, ctx);
}

export async function messageCopyHover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await floatingThread(page, ctx);
  await page
    .locator(`${panelView("thread")} .lf-msg-copy`)
    .first()
    .hover();
  await restPastDwell(page, ctx);
}

export async function panelStatusCut(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const client = ctx.requireServed().client;
  const asked = await client.post({
    kind: "comment",
    attempt: "stills-status-cut",
    text: "Can you tidy the README before the release?",
  });
  await asAgent(ctx, "task", "status", [
    String(asked["id"]),
    "running",
    "--text",
    "Editing the README for your 17 comments: cuts, headings, the checks and data" +
      " line; checking what Claude Code's idle compaction and cache lifetime do",
  ]);
  await ctx.waitUntilReady(await client.state(), { through: "state" });
  await page.locator(".lf-fp-field leaf-text").hover();
  await restPastDwell(page, ctx);
}

export async function panelErrors(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.run(
    raisedErrorsInPage.call("raisePassed", page, "Draft kept; can't be edited here"),
  );
  await ctx.expect(page.locator(".lf-fp-error-dot[data-lf-shown]")).toBeAttached();
  await page.locator(".lf-fp-icon").click();
  await page.locator(".lf-fp-controls").waitFor();
}

export async function panelStatusTerminal(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const client = ctx.requireServed().client;
  const asked = await client.post({
    kind: "comment",
    attempt: "stills-status-terminal",
    text: ASKED_README,
  });
  await asAgent(ctx, "task", "status", [
    String(asked["id"]),
    "running",
    "--text",
    "Cutting the README",
  ]);
  const waits = (state: Record<string, unknown>) => {
    const activity = state["activity"] as Record<string, unknown>;
    Object.assign(activity, {
      presence: "here",
      state: "running",
      intervention: "terminal",
      observed_kind: "terminal",
    });
  };
  const state = (await client.state()) as Record<string, unknown>;
  waits(state);
  await page.route("**/api/state*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    if ("activity" in body) waits(body);
    await route.fulfill({ response, json: body });
  });
  await withoutNews(page);
  await ctx.waitUntilReady(
    state as { readonly reading: string; readonly taken: number },
  );
  await moreMenu(page, ctx);
}

export async function panelUnreachable(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const client = ctx.requireServed().client;
  const state = (await client.state()) as Record<string, unknown>;
  (state["activity"] as Record<string, unknown>)["presence"] = "here";
  await page.route("**/api/state*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    if ("activity" in body) {
      (body["activity"] as Record<string, unknown>)["presence"] = "here";
    }
    await route.fulfill({ response, json: body });
  });
  await withoutNews(page);
  await ctx.waitUntilReady(
    state as { readonly reading: string; readonly taken: number },
  );
  await page.route("**/api/**", (route) => route.abort());
  await ctx.expect(page.locator('.lf-fp-icon[data-lf-tone="blocked"]')).toBeVisible();
}

export async function panelUnsent(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await panelUnreachable(page, ctx);
  await page.locator(".lf-fp-field leaf-text").click();
  await page.keyboard.insertText("Could the second phase start in March?");
  await page.keyboard.press("ControlOrMeta+Enter");
  await ctx
    .expect(page.locator(`${panelView("thread")} .lf-msg-sending`))
    .toBeVisible();
  await ctx.settle();
}

export async function panelRefused(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await withoutNews(page);
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 401, json: { error: "Key refused" } }),
  );
  await ctx
    .expect(page.locator(".lf-fp-field leaf-text"))
    .toHaveAttribute("placeholder", /This tab lost access/);
}

export async function panelErrorsList(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await panelErrors(page, ctx);
  await ctx.openMenu();
  await page.locator('.lf-fp-item[data-lf-row="errors"]').click();
  await ctx.expect(page.locator(".lf-fp-error").first()).toBeVisible();
}

export async function floatingThreadExpanded(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await floatingThread(page, ctx);
  await page.locator(".lf-fp-head-expand").click();
  await ctx.expect(page.locator(`${PANEL}[data-lf-expanded]`)).toBeVisible();
}

export async function detachedThread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.goToThreads();
  await page.locator(".lf-fp-thread", { hasText: "Old release plan" }).click();
  await ctx
    .expect(page.locator(`${panelView("thread")} .lf-thread-quote`))
    .toBeVisible();
}

export async function threadCodeCopy(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "reply", [
    "7b3e0a41",
    "--text",
    "Run this command:\n\n```sh\necho hello\n```\n\nThen continue.",
  ]);
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await floatingThread(page, ctx);
  await page.locator(`${panelView("thread")} pre`).hover();
}

export async function floatingThreadUnread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "reply", [
    "7b3e0a41",
    "--text",
    "The resend recovers every one of them. " +
      "The queue holds each edit until the server confirms it. ".repeat(40),
    "--question",
  ]);
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await floatingThread(page, ctx);
  await ctx
    .expect(page.locator(".lf-fp-head").getByRole("button", { name: "Next unread" }))
    .toBeVisible();
}

export async function panelNewReply(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await floatingThread(page, ctx);
  const view = page.locator(panelView("thread"));
  const messages = view.locator(".lf-msg");
  const sent = (await messages.count()) + 1;
  await page.locator(".lf-fp-field leaf-text").click();
  await page.keyboard.insertText("And over the weekend?");
  await page.keyboard.press("ControlOrMeta+Enter");
  await ctx.expect(messages).toHaveCount(sent);
  await ctx.settle();
  await answerTheTurn(ctx);
  await ctx.expect(view.getByRole("button", { name: "New reply" })).toBeVisible();
}

export async function tasks(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await goToQuestions(page, ctx);
  await ctx.panelTab("Tasks").click();
  await ctx.expect(page.locator(panelView("work-list"))).toBeVisible();
}

export async function tasksPlan(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const served = ctx.requireServed();
  const opened = async (
    cmd: string,
    ...args: ReadonlyArray<string>
  ): Promise<string> => {
    const made = await ctx.leaf([cmd, "create", served.directory, ...args]);
    const last = made.trim().split("\n").at(-1) ?? "";
    return (await ctx.run(decodeJson(EventRecord, last, `${cmd} create`))).id;
  };
  const goal = await opened("task", "page", "--title", "Ship the resend");
  const under = ["--parent", goal];
  const reproduce = await opened(
    "task",
    "page",
    "--title",
    "Reproduce the stall",
    ...under,
  );
  const patch = await opened(
    "task",
    "page",
    "--title",
    "Patch the retry loop",
    ...under,
  );
  await opened(
    "thread",
    "--title",
    "Release window",
    "--question",
    ...under,
    "--text",
    "Can the resend ship on Friday?",
  );
  await opened(
    "task",
    "page",
    "--title",
    "Write the release note",
    "--status",
    "later",
    ...under,
  );
  await asAgent(ctx, "task", "status", [
    reproduce,
    "done",
    "--text",
    "Reproduced in tests/test_resend.py",
  ]);
  await asAgent(ctx, "task", "status", [
    patch,
    "running",
    "--text",
    "Backing off the resend on a stalled socket",
  ]);
  await ctx.waitUntilReady(await served.client.state());
  await tasks(page, ctx);
  const outline = page.locator('[data-lf-walk-key="group:plan"]');
  if ((await outline.count()) > 0) {
    await outline.click();
  }
  await ctx.expect(page.locator(".lf-fp-plan")).toBeVisible();
}

export async function reactionPalette(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await floatingThread(page, ctx);
  const message = page.locator(`${panelView("thread")} .lf-msg:has(.lf-react-strip)`);
  await message.first().hover();
  await message.first().locator(".lf-react-trigger").click();
  await ctx.expect(message.first().locator(".lf-react-palette")).toBeVisible();
}

export async function reactionPressed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await reactionPalette(page, ctx);
  const strip = page.locator(`${panelView("thread")} .lf-react-strip`).first();
  await strip.locator(".lf-react").first().click();
  await ctx.expect(strip.locator('.lf-react[aria-pressed="true"]')).toHaveCount(1);
  await page
    .locator(`${panelView("thread")} .lf-msg-body`)
    .first()
    .click();
  await ctx.expect(strip.locator(".lf-react-palette")).toHaveCount(0);
  await ctx.settle();
}

export async function reactionResting(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await reactionPalette(page, ctx);
  const strip = page.locator(`${panelView("thread")} .lf-react-strip`).first();
  await strip.locator(".lf-react").first().hover();
  await restPastDwell(page, ctx);
}

export async function reactionThread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const attempt = "stills-reaction-thread-cut";
  const cut = await ctx.requireServed().client.post({
    kind: "comment",
    attempt,
    emoji: "✂️",
    anchor: { element: "off-t-workaround", quote: "After 20 seconds" },
  });
  await asAgent(ctx, "thread", "reply", [
    String(cut["id"]),
    "--text",
    "Cut only the timing, or the whole resend paragraph?",
  ]);
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await openThread(page, ctx, attempt);
  await ctx.settle();
}

export async function agentEmojiAnswer(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const served = ctx.requireServed();
  const thanks = await served.client.post({
    kind: "reply",
    parent: "7b3e0a41",
    attempt: "stills-agent-emoji-thanks",
    text: "Thanks, that's clear.",
  });
  const waited = await ctx.leaf(["wait", served.directory]);
  const jsonLine = assertPresent(
    waited.split("\n").find((line) => line.startsWith("{")),
    "wait returned no JSON line",
  );
  const delivery = await ctx.run(decodeDeliveryJson(jsonLine));
  const reference = assertPresent(
    delivery.batches.flatMap((b) => b.events).find((ev) => ev.id === thanks["id"])
      ?.answer?.ref,
    "missing answer ref for thanks reply",
  );
  await ctx.leaf(["thread", "reply", reference, "--done", "--emoji", "👍"]);
  await ctx.waitUntilReady(await served.client.state());
  await floatingThread(page, ctx);
  await ctx.settle();
}

export async function floatingThreadRetitled(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "edit", ["7b3e0a41", "--title", "Ship it?"], {
    voiced: true,
  });
  await ctx.waitUntilReady(await ctx.requireServed().client.state(), {
    through: "state",
  });
  await floatingThread(page, ctx);
  await ctx.expect(page.locator(".lf-fp-head .lf-fp-title")).toHaveText("Ship it?");
}

export async function summaryPanel(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await summarizePlanBackups(ctx);
  await ctx.waitUntilReady(await ctx.requireServed().client.state(), {
    through: "state",
  });
  await ctx.run(threadsInPanelInPage.call("choose", page));
  await ctx.goToThreads();
  await page.locator(".lf-fp-thread", { hasText: "old backup" }).click();
  await ctx
    .expect(page.locator(`${panelView("thread")} .lf-summary-checkpoint`))
    .toBeVisible();
  await page.mouse.move(0, 0);
}

export async function panelReplyEmpty(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.run(threadsInPanelInPage.call("choose", page));
  await ctx.goToThreads();
  await page.locator(".lf-fp-thread:not([data-lf-resolved])").last().click();
  await ctx.expect(page.locator(panelView("thread"))).toBeVisible();
  await page.locator(".lf-fp-field leaf-text").click();
  await ctx.expect(page.locator(".lf-fp-field leaf-text")).toBeFocused();
}

export async function panelRewriteGrown(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await panelReplyEmpty(page, ctx);
  const messages = page.locator(".lf-fp-view .lf-msg");
  const sent = (await messages.count()) + 1;
  await page.keyboard.insertText(
    "Then we should never do things like that, and think hard about how to " +
      "prevent it: we are building a good system.",
  );
  await page.keyboard.press("ControlOrMeta+Enter");
  await ctx.expect(messages).toHaveCount(sent);
  await page.locator(".lf-fp-field leaf-text").click();
  await page.keyboard.press("ArrowUp");
  await ctx.expect(page.locator(".lf-msg-editor leaf-text")).toBeFocused();
  for (let line = 0; line < 6; line += 1) {
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(`Line ${line} of the words added after the last one.`);
  }
  await ctx.settle();
}

export async function panelDictating(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  if (
    !(await page.evaluate<boolean>(
      asBrowserFn(
        "() => Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition)",
      ),
    ))
  ) {
    throw new Error(
      "Dictate: this engine has no speech recognition, so no field offers it",
    );
  }
  await page.locator(".lf-fp-field leaf-text").click();
  const dictate = page.locator(".lf-fp-field .lf-compose-dictate");
  await ctx.expect(dictate).toBeVisible();
  await dictate.evaluate(
    asBrowserFn(`button => {
      button.setAttribute("aria-pressed", "true");
      button.dataset.lfDictation = "listening";
    }`),
  );
  await ctx.settle();
}

export async function panelResolved(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await floatingThread(page, ctx);
  await page.locator(panelView("thread")).focus();
  await page.keyboard.press("r");
  await ctx
    .expect(page.locator(".lf-fp-field leaf-text"))
    .toHaveAttribute("data-lf-says", "notice");
}

export async function panelResolvedThread(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const target = "7b3e0a41";
  await asAgent(ctx, "thread", "resolve", [target]);
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await ctx.run(threadsInPanelInPage.call("choose", page));
  await ctx.goToThreads();
  const row = page.locator(`.lf-fp-thread[data-lf-key="${target}"]`);
  if (!(await row.isVisible())) {
    await page
      .locator(".lf-fp-view .lf-rows-group button", { hasText: "Resolved" })
      .click();
  }
  await row.click();
  await ctx.expect(page.locator(panelView("thread"))).toBeVisible();
  await ctx.expect(page.locator(".lf-fp-head .lf-reopen")).toBeVisible();
  await page.locator(panelView("thread")).focus();
  await ctx.settle();
}

export async function panelDraftKept(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = page.locator(".lf-response-control");
  await page.locator("#race-lede").click({ modifiers: ["Alt"] });
  await ctx.expect(field).toBeFocused();
  await page.keyboard.type("Say which write wins before the timeline.");
  await page.keyboard.press("Escape");
  await page.evaluate(asBrowserFn("() => document.activeElement?.blur()"));
  await ctx
    .expect(
      page.locator(
        ".lf-fp-row [data-lf-drafts]:is(.lf-fp-news, .lf-fp-news-dot):visible",
      ),
    )
    .toBeVisible();
  await ctx.settle();
}

export async function walkedToDraft(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await panelDraftKept(page, ctx);
  await page.keyboard.press("t");
  await ctx.settle();
}

export async function leafDraftKept(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await panelDraftKept(page, ctx);
  await page.locator("body").focus();
  await page.keyboard.press(".");
  await ctx.expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
  await ctx
    .expect(page.locator(".lf-fp-news-dot[data-lf-drafts][data-lf-shown]"))
    .toBeVisible();
  await ctx.settle();
}

export async function leafFolded(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("body").focus();
  await page.keyboard.press(".");
  await ctx.expect(page.locator(PANEL)).toHaveAttribute("data-lf-rest", "mark");
  await ctx.expect(page.locator(".lf-fp-badge[data-lf-shown]")).toBeVisible();
  await ctx.expect(page.locator(".lf-fp-news-dot[data-lf-shown]")).toBeVisible();
  await ctx.settle();
}

export async function panelDrawMode(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.keyboard.press("w");
  await ctx.expect(page.locator(".lf-fp-mode")).toHaveText("Draw");
}

export async function panelSelection(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#plan-status").evaluate(
    asBrowserFn(`p => {
      const text = [...p.childNodes].find(
        (node) => node.nodeType === Node.TEXT_NODE && node.length > 30,
      );
      const range = document.createRange();
      range.setStart(text, 0);
      range.setEnd(text, Math.min(40, text.length));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }`),
  );
  await ctx
    .expect(page.locator(".lf-fp-field leaf-text"))
    .toHaveAttribute("data-lf-says", "selection");
}

export async function questions(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await goToQuestions(page, ctx);
}

export async function questionsQuestion(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const question =
    "Can you review the change or name a reviewer, then merge it after checking the build?";
  await asAgent(ctx, "thread", "create", [
    "--title",
    "The build",
    "--element",
    "plan-context",
    "--text",
    question,
    "--question",
  ]);
  await page.reload();
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await questions(page, ctx);
  await page
    .locator(".lf-fp-work-item", { hasText: question })
    .scrollIntoViewIfNeeded();
}

export async function questionsThreadChoice(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await asAgent(ctx, "thread", "create", [
    "--title",
    "Pull request timing",
    "--element",
    "plan-context",
    "--text",
    "Open the pull request now, or hold it?\n\n" +
      '<lf-options id="pr-timing">\n' +
      '<lf-option id="pr-now" label="Open it now"><strong>Open it now</strong></lf-option>\n' +
      '<lf-option id="pr-hold" label="Hold it"><strong>Hold it</strong></lf-option>\n' +
      "</lf-options>",
  ]);
  await page.reload();
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await questions(page, ctx);
  const card = page.locator('.lf-fp-work-item[data-lf-question-id="widget:pr-timing"]');
  await card.scrollIntoViewIfNeeded();
  await card.focus();
}

export async function questionsChoice(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await questions(page, ctx);
  const card = page.locator(
    '.lf-fp-work-item[data-lf-question-id="widget:decision-dedupe"]',
  );
  await card.scrollIntoViewIfNeeded();
}

export async function questionsChoiceAnswered(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await questionsChoice(page, ctx);
  const card = page.locator(
    '.lf-fp-work-item[data-lf-question-id="widget:decision-dedupe"]',
  );
  await card.locator(".lf-fp-answer").first().click();
  await ctx.expect(card.locator(".lf-fp-said")).toContainText("Answered:");
}

export async function questionsLongAnswerHeld(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await questions(page, ctx);
  const card = page.locator(
    '.lf-fp-work-item[data-lf-question-id="widget:cu-nextest-choice"]',
  );
  await card.scrollIntoViewIfNeeded();
  await card.locator(".lf-fp-answer", { hasText: "Ask Tomasz" }).click();
  await ctx.expect(card.locator(".lf-fp-said")).toContainText("Answered:");
}

export async function tasksRunning(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const served = ctx.requireServed();
  const task = async (title: string): Promise<string> => {
    const made = await ctx.leaf([
      "task",
      "create",
      served.directory,
      "page",
      "--title",
      title,
    ]);
    const last = made.trim().split("\n").at(-1) ?? "";
    return (await ctx.run(decodeJson(EventRecord, last, "task create"))).id;
  };
  const client = await watched(ctx);
  const fixing = await task("Fix the repeated option cards");
  await task("Check the rollout");
  const asked = await client.post({
    kind: "comment",
    attempt: "stills-tasks-running",
    text: "Can you tidy the README before the release?",
  });
  await asAgent(ctx, "task", "status", [
    fixing,
    "running",
    "--text",
    "Scoring the draft against main on the ask cases, three runs of each variant",
  ]);
  await asAgent(ctx, "task", "status", [
    String(asked["id"]),
    "running",
    "--text",
    "Cutting the install section",
  ]);
  await ctx.waitUntilReady(await client.state());
  await tasks(page, ctx);
}

const agentOnAComment = async (
  _page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> => {
  const client = await watched(ctx);
  const asked = await client.post({
    kind: "comment",
    attempt: "stills-on-it-comment-1",
    text: ASKED_README,
  });
  for (const line of ["Reading the README", "Cutting the install section"]) {
    await asAgent(ctx, "task", "status", [
      String(asked["id"]),
      "running",
      "--text",
      line,
    ]);
  }
  await ctx.waitUntilReady(await client.state(), { through: "state" });
};

export async function threadOnIt(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await agentOnAComment(page, ctx);
  await ctx.run(threadsInPanelInPage.call("choose", page));
  await ctx.goToThreads();
  await page.locator(".lf-fp-thread", { hasText: ASKED_README }).click();
  await ctx
    .expect(page.locator(`${panelView("thread")} .lf-msg`).first())
    .toBeVisible();
  await onItAged(page, ctx);
}

export async function threadTaskOnIt(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const client = await watched(ctx);
  const served = ctx.requireServed();
  const replied = await ctx.leaf([
    "thread",
    "reply",
    served.directory,
    "7b3e0a41",
    "--text",
    "Rerunning the stall test before the release.",
    "--task",
    "Rerun the stall test",
    "--running",
    "Forcing 500 stalls on the patched build",
  ]);
  const taskId = (
    await ctx.run(
      decodeJson(EventRecord, replied.trim().split("\n").at(-1) ?? "", "thread reply"),
    )
  ).id;
  await asAgent(ctx, "task", "status", [
    taskId,
    "running",
    "--text",
    "Comparing the stall counts",
  ]);
  await ctx.waitUntilReady(await client.state(), { through: "state" });
  await openThread(page, ctx, "7b3e0a41");
  await onItAged(page, ctx);
}

export async function threadsOnIt(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await agentOnAComment(page, ctx);
  await ctx.goToThreads();
  await onItAged(page, ctx);
}

export async function threadsScrolled(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.goToThreads();
  await page
    .locator(panelView("threads"))
    .evaluate(asBrowserFn("view => { view.scrollTop = 36; }"));
  await ctx.settle();
}

export async function threadsDrafts(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = page.locator(".lf-response-control");
  await page.locator("#off-lede").click({ modifiers: ["Alt"] });
  await ctx.expect(field).toBeFocused();
  await page.keyboard.type("Lead with the decision, then the evidence.");
  await page.locator("#off-facts").click({ modifiers: ["Alt"] });
  await ctx.expect(field).toBeFocused();
  await page.keyboard.type("Cite the telemetry window here.");
  await page.keyboard.press("Escape");
  await page.locator('[data-lf-margin-for="off-t-resync"] .lf-margin-marker').click();
  const reply = page.locator(".lf-margin-preview .lf-page-thread leaf-text");
  await ctx.expect(reply).toBeFocused();
  await page.keyboard.type("And the support macro, before Friday.");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await ctx.goToThreads();
  await ctx.settle();
}

export async function threadsReturning(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const returning = "7b3e0a41";
  await asAgent(ctx, "thread", "resolve", [returning]);
  await ctx.waitUntilReady(await ctx.requireServed().client.state());
  await ctx.goToThreads();
  const count = page
    .locator(".lf-fp-filters button", { hasText: "Threads" })
    .locator(".lf-fp-count");
  const opened = Number.parseInt(await count.innerText(), 10);
  await asAgent(ctx, "thread", "reply", [
    returning,
    "--text",
    "The resend covers a cold start too.",
  ]);
  await asAgent(ctx, "thread", "create", [
    "--title",
    "Beta notes",
    "--text",
    "Should the beta notes mention the resend?",
  ]);
  await ctx.expect(count).toHaveText(String(opened + 2));
  await ctx.settle();
}

export async function pageSearch(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await searchFor(page, ctx, "notebooks");
}

export async function tocMapSearch(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await searchFor(page, ctx, "policy");
}

export async function tabsSideSearch(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await searchFor(page, ctx, "alert");
  await page.waitForSelector("[data-lf-tab-mark]");
}

export async function partsSearch(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await searchFor(page, ctx, "check");
  await page.waitForSelector("[data-lf-tab-mark]");
}

export async function acceptedPageSearch(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await pageSearch(page, ctx);
  await page.keyboard.press("Enter");
  await ctx
    .expect(page.getByRole("searchbox", { name: "Search page text" }))
    .not.toBeVisible();
}

export async function selectedPassageResponses(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await pageSearch(page, ctx);
  await page.keyboard.press("Enter");
  await ctx
    .expect(page.getByRole("searchbox", { name: "Search page text" }))
    .not.toBeVisible();
  await page.keyboard.press("c");
  await page.keyboard.press("Tab");
  await page.keyboard.press("e");
  await ctx
    .expect(page.getByRole("button", { name: "Suggest", exact: true }))
    .toBeVisible();
}

export async function commandReference(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.keyboard.press("Tab");
  await page.keyboard.press("?");
  await ctx.expect(page.locator(".lf-command-reference[open]")).toBeVisible();
}

export async function commandReferenceSearch(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commandReference(page, ctx);
  await page.getByRole("combobox", { name: "Search commands" }).fill("comment");
}

export async function commandReferenceScrolled(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await commandReference(page, ctx);
  await page
    .locator(".lf-command-reference-results")
    .evaluate(asBrowserFn("list => { list.scrollTop = 420; }"));
  await ctx.settle();
}

export async function pageMap(page: Playwright.Page, ctx: DriveContext): Promise<void> {
  await page.keyboard.press("Tab");
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+P");
  await ctx.expect(page.locator(".lf-page-map-dialog[open]")).toBeVisible();
}

export async function pageMapScrolled(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await pageMap(page, ctx);
  await page
    .locator(".lf-page-map-list")
    .evaluate(asBrowserFn("list => { list.scrollTop = 100; }"));
  await ctx.settle();
}

export async function progressMessages(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openThread(page, ctx, "bg-progress-question");
}

export async function panelByKeyboard(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+t");
  await page.waitForFunction(
    asBrowserFn("selector => document.activeElement?.matches(selector)"),
    `${panelView("threads")} .lf-fp-thread`,
  );
}

export async function pageCommentEmpty(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.keyboard.press("c");
  await ctx.expect(page.locator(".lf-fp-field leaf-text")).toBeFocused();
}

export async function pageCommentResting(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await pageCommentEmpty(page, ctx);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.waitForFunction(
    asBrowserFn(
      "() => !document.querySelector('.lf-fp-field').matches(':focus-within')",
    ),
  );
}

export async function panelReplyLong(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.run(threadsInPanelInPage.call("choose", page));
  await ctx.goToThreads();
  await page.locator(".lf-fp-thread:not([data-lf-resolved])").last().click();
  await ctx.expect(page.locator(panelView("thread"))).toBeVisible();
  await page.locator(".lf-fp-field leaf-text").click();
  await page.keyboard.insertText(LONG_DRAFT);
}

export async function pageCommentLong(page: Playwright.Page): Promise<void> {
  await page.locator(".lf-fp-field leaf-text").click();
  await page.keyboard.insertText(LONG_DRAFT);
}

export async function pageCommentSendShown(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = page.locator(".lf-fp-field leaf-text");
  await field.click();
  let reached = false;
  for (const word of LONG_DRAFT.split(/\s+/)) {
    await page.keyboard.insertText(`${word} `);
    await ctx.rendered();
    if (
      await field.evaluate(
        asBrowserFn("(node) => node.matches(':state(corner-taken)')"),
      )
    ) {
      reached = true;
      break;
    }
  }
  if (!reached) throw new Error("the draft never reached Send's corner");
  const box = assertPresent(
    await page.locator(".lf-fp-field .lf-compose-submit").boundingBox(),
  );
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await ctx
    .expect(page.locator(".lf-fp-field .lf-compose-field"))
    .toHaveAttribute("data-lf-send-armed", "");
  await page.mouse.move(x + 1, y);
  await restPastDwell(page, ctx);
}

export async function pageCommentError(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await pageCommentLong(page);
  await errorAbout(page, ctx, ".lf-fp-field");
}

export async function menuSearch(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await moreMenu(page, ctx);
  await page.locator(".lf-fp-search").click();
}

export async function captureArea(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#plan-context").scrollIntoViewIfNeeded();
  await captureMenu(page, ctx);
  await page.mouse.move(100, 200);
  await page.mouse.down();
  await page.mouse.move(360, 350, { steps: 4 });
}

export async function captureSmallDrag(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#plan-current").scrollIntoViewIfNeeded();
  await captureMenu(page, ctx);
  const target = assertPresent(await page.locator("#plan-current").boundingBox());
  const left = Math.round(target.x) + 45;
  const top = Math.round(target.y) + 8;
  await page.mouse.move(left, top);
  await page.mouse.down();
  await page.mouse.move(left + 88, top + 44, { steps: 8 });
}

export async function versionsLastSeen(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.evaluate(
    asBrowserFn(`() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true, get: () => window.__lfVisibility ?? 'visible',
    });
    window.__lfVisibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
  }`),
  );
  const served = ctx.requireServed();
  while ((await served.client.state())["seen"] == null) {
    await page.waitForTimeout(50);
  }
  const source = path.join(served.directory, "index.html");
  for (const [oldText, newText, note] of [
    ["One question is", "One choice is", "Called the question a choice"],
    ["One choice is", "Only one choice is", "Reworded the status line"],
  ] as const) {
    const content = fs.readFileSync(source, "utf8");
    fs.writeFileSync(source, content.replace(oldText, newText), "utf8");
    await asAgent(ctx, "page", "stamp", ["--text", note]);
  }
  await page.evaluate(
    asBrowserFn(`() => {
    window.__lfVisibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
  }`),
  );
  await ctx.expect(page.locator(".lf-live")).toContainText("since v3");
  await page.locator("body").focus();
  await page.keyboard.press("g");
  await page.keyboard.press("Shift+V");
  await page.locator(".lf-fp-version").first().waitFor();
}

export async function goTo(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("g");
  await page.waitForFunction(
    asBrowserFn("() => document.body.hasAttribute('data-lf-go-to-active')"),
  );
}

export async function selectMode(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("s");
  await page.waitForFunction(
    asBrowserFn(
      "() => [...document.querySelectorAll('.lf-select-mode-hints .lf-chip-seat')]" +
        ".some((seat) => seat.checkVisibility())",
    ),
  );
}

export async function goToMidPage(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.keyboard.press("d");
  await ctx.scrollSettled();
  await goTo(page);
}

export async function panelGoTo(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.goToThreads();
  await ctx.rendered();
  await goTo(page);
}

export async function menuGoTo(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.goToThreads();
  await page.locator(".lf-fp-tab", { hasText: "Menu" }).click();
  await ctx.rendered();
  await goTo(page);
}

export async function goToThreadsState(
  _page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await ctx.goToThreads();
}
