/**
 * State drivers for gallery widgets, tabs, drawers, drawings, screenshots, images,
 * drafts, playgrounds, traces, motion, timelines, charts, options, board, and contents.
 */
import fs from "node:fs";
import path from "node:path";
import type * as Playwright from "playwright-core";
import {
  goToThreads,
  panelView,
  scrollSettled,
  settle,
  waitUntilReady,
} from "../browser.ts";
import type { DriveContext } from "../visits.ts";
import {
  asAgent,
  assertPresent,
  dialDepth,
  keyboardModality,
  openThread,
  pasteScreenshot,
  restPastDwell,
  stateDrivesInPage,
} from "./helpers.ts";

export async function printedExhibit(page: Playwright.Page): Promise<void> {
  await page.emulateMedia({ media: "print" });
}

export async function failedWidget(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await stateDrivesInPage.call("failExhibit", page);
  await ctx.expect(page.locator("#failed-exhibit > .lf-error")).toBeVisible();
}

export async function failedWidgetDraft(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await stateDrivesInPage.call("saveOpeningEdit", page);
  await page.route("**/widgets/lf-draft.js*", (route) => route.abort());
  await page.reload();
  await waitUntilReady(page, await ctx.requireServed().client.state());
  const failure = page.locator("#ed-opening .lf-error");
  await ctx.expect(failure).toBeVisible();
  await failure.evaluate((box) => {
    box.scrollIntoView({ block: "center", behavior: "instant" });
  });
  await scrollSettled(page);
}

export async function planErase(page: Playwright.Page): Promise<void> {
  await page.locator("#plan-erase > h3").evaluate((element) => {
    element.scrollIntoView({ block: "start", behavior: "instant" });
  });
  await scrollSettled(page);
}

/** The work review's plan, a tree of steps under each goal. */
export async function workByGoal(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "By goal", exact: true }).click();
  await settle(page);
}

/** The work review's questions and tasks, with the folds under them open. */
export async function workFoldsOpen(page: Playwright.Page): Promise<void> {
  for (const fold of await page.locator(".lf-work-fold > summary:visible").all())
    await fold.click();
  await settle(page);
}

export async function recordedVideo(page: Playwright.Page): Promise<void> {
  await page
    .locator("#bg-gallery-tabs")
    .getByRole("tab", { name: "Page & layout", exact: true })
    .click();
  await page.locator("#bg-recorded-media").scrollIntoViewIfNeeded();
}

export async function recordedVideoByKeyboard(page: Playwright.Page): Promise<void> {
  await recordedVideo(page);
  await keyboardModality(page);
  await page.locator("#bg-recording").focus();
}

export async function tabByKeyboard(page: Playwright.Page): Promise<void> {
  await keyboardModality(page);
  await page.getByRole("tab").first().focus();
}

export async function tabByPointer(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab").nth(1).hover();
}

export async function boxedTabByKeyboard(page: Playwright.Page): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Page & layout", { exact: true })
    .click();
  await page.locator("#bg-tabs").scrollIntoViewIfNeeded();
  await keyboardModality(page);
  await page.locator("#bg-tabs .lf-tab-btn").first().focus();
}

export async function queueStepByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await keyboardModality(page);
  await page.locator('#ar-queue [role="tab"][aria-selected="true"]').focus();
  await page.keyboard.press("ArrowDown");
  await ctx
    .expect(page.locator('#ar-queue [role="tab"]:focus'))
    .toHaveAttribute("aria-selected", "true");
  await scrollSettled(page);
}

export async function sideTabDrawer(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const toggle = page.locator("#ar-queue > .lf-tabbar .lf-tabbar-toggle");
  await ctx.expect(toggle).toBeVisible();
  await toggle.click();
  await ctx.expect(page.locator("#ar-queue > .lf-tabstrip")).toBeVisible();
  await scrollSettled(page);
}

export async function partsThinDrawer(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const toggle = page.locator("#parts-cases > .lf-tabbar .lf-tabbar-toggle");
  await ctx.expect(toggle).toBeVisible();
  await toggle.click();
  await ctx.expect(page.locator("#parts-cases > .lf-tabstrip")).toBeVisible();
  await scrollSettled(page);
}

export async function boxedTabPressedWhilePinned(page: Playwright.Page): Promise<void> {
  await page.evaluate(() => {
    scrollBy(
      0,
      document.getElementById("pr-impact-views")!.getBoundingClientRect().top + 240,
    );
  });
  await scrollSettled(page);
  await page
    .locator("#pr-impact-views")
    .getByRole("tab", { name: "Calls in one function" })
    .click();
  await scrollSettled(page);
}

export async function boxedTabPanelByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await boxedTabByKeyboard(page);
  await page.keyboard.press("Tab");
  await ctx.expect(page.locator("#bg-tabs > lf-tab:not([hidden])")).toBeFocused();
}

export async function drawingComment(page: Playwright.Page): Promise<void> {
  const guide = page.locator("#bg-drawing-comments-guide");
  await guide.scrollIntoViewIfNeeded();
  await settle(page);
  const box = assertPresent(await guide.boundingBox());
  await page.keyboard.press("w");
  await page.mouse.move(box.x + 25, box.y + 15);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + 32, { steps: 12 });
  await page.mouse.move(box.x + 80, box.y + 48, { steps: 12 });
  await page.mouse.up();
  await page.locator(".lf-compose-drawing").waitFor({ state: "visible" });
  await settle(page);
  await page
    .locator('.lf-compose-drawing canvas[data-lf-drawing-context="ready"]')
    .waitFor({ state: "visible" });
}

export async function drawingCommentHover(page: Playwright.Page): Promise<void> {
  await drawingComment(page);
  await page.locator(".lf-compose-drawing .lf-media-open").hover();
}

export async function drawingCommentKeyboard(page: Playwright.Page): Promise<void> {
  await drawingComment(page);
  await page.getByRole("button", { name: "Undo last stroke" }).focus();
}

export async function drawingPhotoComment(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await drawingComment(page);
  const field = page.locator(".lf-response-control");
  await field.focus();
  await pasteScreenshot(page, ctx, field);
}

export async function playgroundText(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = page.getByRole("textbox", { name: "Value" }).last();
  await field.scrollIntoViewIfNeeded();
  await page.keyboard.press("Tab");
  await field.fill("80");
  await ctx.expect(field).toHaveValue("80");
}

export async function playgroundChoice(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("Tab");
  const radio = page.locator("lf-playground input[type=radio]").first();
  await radio.scrollIntoViewIfNeeded();
  await radio.focus();
}

export async function playgroundInfo(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const info = page.locator("#look-evenings .lf-playground-info").nth(1);
  await info.scrollIntoViewIfNeeded();
  await info.hover();
  await ctx
    .expect(page.locator(".lf-playground-pictures[data-lf-playground-drawn]"))
    .toBeVisible();
}

export async function motionControls(page: Playwright.Page): Promise<void> {
  const select = page.locator(".lf-motion-speed select").first();
  await select.scrollIntoViewIfNeeded();
  await select.focus();
}

export async function timelineSteps(page: Playwright.Page): Promise<void> {
  await page.locator("#race .lf-timeline-controls").scrollIntoViewIfNeeded();
}

export async function timelineStepList(page: Playwright.Page): Promise<void> {
  await page
    .locator("#race")
    .getByRole("button", { name: "Next" })
    .click({ clickCount: 2 });
  await page.mouse.move(0, 0);
  await page.locator("#race .lf-timeline-steps").scrollIntoViewIfNeeded();
}

export async function optionEmpty(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = page.locator(".lf-options-write leaf-text").first();
  await field.scrollIntoViewIfNeeded();
  await field.click();
  await ctx.expect(field).toBeFocused();
}

export async function optionPicked(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const option = page.locator("#plan-hand-over");
  await option.scrollIntoViewIfNeeded();
  await option.click();
  await ctx.expect(option).toHaveAttribute("selected", "");
}

/** A version takes out the option the user picked. */
export async function optionRemoved(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await optionPicked(page, ctx);
  const served = ctx.requireServed();
  const source = path.join(served.directory, "index.html");
  const html = fs.readFileSync(source, "utf8");
  const option = /<lf-option id="plan-hand-over"[\s\S]*?<\/lf-option\s*>/;
  fs.writeFileSync(source, html.replace(option, ""), "utf8");
  await asAgent(ctx, "page", "publish", ["--text", "Withdrew an option"]);
  await waitUntilReady(page, await served.client.state());
  await ctx.expect(page.locator("#plan-hand-over")).toHaveCount(0);
}

export async function optionAnswered(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#off-release-hold").click();
  await ctx.expect(page.locator(".lf-fp-row .lf-fp-badge")).toHaveText("2");
}

export async function optionReferences(page: Playwright.Page): Promise<void> {
  await page.locator("#off-workaround-review").scrollIntoViewIfNeeded();
}

export async function optionReferenceHovered(page: Playwright.Page): Promise<void> {
  await optionReferences(page);
  await page.locator("#off-workaround-approve").hover();
}

export async function optionRowByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await optionReferences(page);
  await keyboardModality(page);
  await page.locator("#off-workaround-revise .lf-pick").focus();
  await ctx
    .expect(page.locator("#off-workaround-revise"))
    .toHaveCSS("outline-style", "solid");
}

export async function settledOptionRowByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const settled = page.locator("#comparison-policy .lf-settled");
  await settled.scrollIntoViewIfNeeded();
  const box = assertPresent(await settled.boundingBox());
  await settled.click({ position: { x: 8, y: box.height / 2 } });
  await keyboardModality(page);
  await page.locator("#comparison-policy-current .lf-pick").focus();
  await ctx
    .expect(page.locator("#comparison-policy-current .lf-key-badge[data-lf-key-face]"))
    .toHaveCount(1);
}

export async function retainedQuote(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Threads", { exact: true })
    .click();
  const sample = page.locator("#bg-retained-quote-sample");
  await sample.scrollIntoViewIfNeeded();
  await ctx.expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  const child = sample.frameLocator("iframe");
  await goToThreads(page, child);
  await child.locator('.lf-fp-thread[data-lf-key="bg-retained-quote-thread"]').click();
  await ctx
    .expect(child.locator(`${panelView("thread")} .lf-msg`).first())
    .toBeVisible();
}

export async function retainedQuoteFull(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await retainedQuote(page, ctx);
  const child = page.locator("#bg-retained-quote-sample").frameLocator("iframe");
  await ctx.expect(child.locator(`${panelView("thread")} .lf-msg-new`)).toHaveCount(0);
  const full = child.locator(".lf-quote-label").getByRole("button");
  await full.click();
  await ctx.expect(full).toHaveAttribute("aria-expanded", "true");
}

export async function screenshotComparison(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  await page.locator("#bg-shot-guide").scrollIntoViewIfNeeded();
}

export async function screenshotPair(page: Playwright.Page): Promise<void> {
  await screenshotComparison(page);
  const shot = page.locator("#bg-shot");
  await shot.locator(".lf-shot-views").getByText("Pair", { exact: true }).click();
  await shot.locator(".lf-shot-toolbar").evaluate((node) => {
    node.scrollIntoView({ block: "start" });
  });
}

export async function screenshotSliderBefore(page: Playwright.Page): Promise<void> {
  await screenshotComparison(page);
  const shot = page.locator("#bg-shot");
  await shot.locator(".lf-shot-views").getByText("Slider", { exact: true }).click();
  const divider = shot.getByRole("slider");
  await divider.focus();
  await page.keyboard.press("End");
  await shot.getByRole("button", { name: "Image options" }).click();
  await shot.getByRole("checkbox", { name: "Outline changes", exact: true }).check();
  await shot.locator(".lf-shotdiff > span").first().waitFor();
  await page.keyboard.press("Escape");
  await shot.scrollIntoViewIfNeeded();
}

export async function screenshotPixels(page: Playwright.Page): Promise<void> {
  await screenshotComparison(page);
  const shot = page.locator("#bg-shot");
  await shot.locator(".lf-shot-views").getByText("Pixels", { exact: true }).click();
}

export async function screenshotViewsKeyboard(page: Playwright.Page): Promise<void> {
  await screenshotComparison(page);
  await page
    .locator("#bg-shot .lf-shot-views")
    .getByText("Pair", { exact: true })
    .evaluate((node) => {
      node.focus({ focusVisible: true });
    });
  await page.keyboard.press("Shift");
}

export async function dialKeyboard(page: Playwright.Page): Promise<void> {
  await dialDepth(page, "Read").evaluate((node) => {
    node.focus({ focusVisible: true });
  });
  await page.keyboard.press("Shift");
}

export async function screenshotViewHover(page: Playwright.Page): Promise<void> {
  await screenshotComparison(page);
  await page
    .locator("#bg-shot .lf-shot-views")
    .getByText("Slider", { exact: true })
    .hover();
}

export async function dialPress(page: Playwright.Page): Promise<void> {
  await dialDepth(page, "Skim").hover();
  await page
    .locator(".lf-dial-hang-panel .lf-dial-hang")
    .waitFor({ state: "attached" });
  await page.mouse.down();
}

export async function screenshotOptions(page: Playwright.Page): Promise<void> {
  await screenshotComparison(page);
  const shot = page.locator("#bg-shot");
  await shot.getByRole("button", { name: "Image options" }).click();
  await shot.locator(".lf-shot-toolbar").evaluate((node) => {
    node.scrollIntoView({ block: "start" });
  });
  await shot.scrollIntoViewIfNeeded();
}

export async function screenshotStartup(page: Playwright.Page): Promise<void> {
  await page.locator("#rn-console-section").evaluate((node) => {
    node.scrollIntoView({ block: "start" });
  });
}

export async function optionsStartup(page: Playwright.Page): Promise<void> {
  await page.locator("#rn-publication-decision").evaluate((node) => {
    node.scrollIntoView({ block: "start" });
  });
}

export async function imageInPage(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Threads", exact: true }).click();
  await page.locator("#bg-image-viewer").scrollIntoViewIfNeeded();
}

export async function threadPicture(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openThread(page, ctx, "2be2443f0bb6cc49fc86b52f340e6073");
  const picture = page.locator(`${panelView("thread")} .lf-message-media img`).first();
  await picture.evaluate((image: HTMLImageElement) => image.decode());
  await picture.scrollIntoViewIfNeeded();
}

export async function imageViewer(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await openThread(page, ctx, "2be2443f0bb6cc49fc86b52f340e6073");
  await page
    .locator(`${panelView("thread")} .lf-media-open`)
    .first()
    .click();
  await page
    .getByRole("dialog", { name: "Image viewer" })
    .waitFor({ state: "visible" });
}

export async function imageSteps(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  await page.locator("#bg-capture-docs-reviewed").click();
  await page.locator("#lf-media-viewer img.pswp__img").waitFor({ state: "visible" });
}

export async function optionLong(page: Playwright.Page): Promise<void> {
  const field = page.locator(".lf-options-write leaf-text").first();
  await field.scrollIntoViewIfNeeded();
  await field.click();
  await page.keyboard.insertText(
    "Page the on-call owner only when the canary fails twice in a row, hold the " +
      "rollout until they acknowledge, and send every single failed probe to the " +
      "team channel instead, so the deploy trains stop paging anyone at all while " +
      "a real outage still reaches a person within a couple of minutes",
  );
}

export async function optionOwnWords(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await optionLong(page);
  await page.keyboard.press("Enter");
  await ctx
    .expect(page.locator("#ar-canary-choice lf-option[data-lf-gen]"))
    .toHaveCount(1);
  await settle(page);
}

export async function optionSendHover(page: Playwright.Page): Promise<void> {
  const cell = page.locator("#bg-choice .lf-options-write");
  await cell.locator("leaf-text").click();
  await page.keyboard.insertText("Keep the current behavior");
  await cell.locator(".lf-compose-submit").hover();
  await restPastDwell(page);
}

export async function optionsInPane(page: Playwright.Page): Promise<void> {
  await page.getByText("Checkout p99 latency", { exact: true }).click();
  await page.locator("#ar-latency-decision > lf-options").scrollIntoViewIfNeeded();
}

export async function tallyAfterAnAnswer(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const nextQuestion = page.locator("#ar-left .lf-tally-next");
  await nextQuestion.click();
  await page.locator("#ar-canary-consecutive").click();
  await ctx
    .expect(page.locator("#ar-left").getByText("8 left to answer", { exact: true }))
    .toBeVisible();
  await nextQuestion.click();
  await ctx.expect(page.locator("#ar-latency-decision")).toBeFocused();
  await settle(page);
}

export async function cardGrabbed(page: Playwright.Page): Promise<void> {
  await keyboardModality(page);
  await page.locator("#card-tz .lf-grip").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowLeft");
}

export async function cardDragged(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const grip = assertPresent(await page.locator("#card-tz .lf-grip").boundingBox());
  const blocking = assertPresent(await page.locator("#col-blocking").boundingBox());
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    blocking.x + blocking.width / 2,
    blocking.y + blocking.height - 8,
    { steps: 12 },
  );
  await ctx.expect(page.locator("#card-tz.lf-inhand")).toBeVisible();
  await ctx.expect(page.locator("#col-blocking.lf-lands-in")).toBeVisible();
}

export async function activityFeed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await cardGrabbed(page);
  await page.keyboard.press("Enter");
  await ctx.expect(page.locator("#col-blocking #card-tz")).toBeVisible();
  const notice = page.locator("#triage-activity .lf-activity-news");
  await ctx.expect(notice).toContainText("new");
  await notice.click();
  await ctx
    .expect(
      page.locator("#triage-activity .lf-activity-row").filter({ hasText: "moved" }),
    )
    .toBeVisible();
  await page.locator("#triage-moves").scrollIntoViewIfNeeded();
}

export async function glossOpen(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  const gloss = page.locator("#bg-gloss");
  await gloss.scrollIntoViewIfNeeded();
  await gloss.click();
  await ctx.expect(gloss.locator(".lf-gloss-popover")).toBeVisible();
}

export async function galleryAge(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  await page.locator("#bg-age").scrollIntoViewIfNeeded();
}

export async function briefObserved(page: Playwright.Page): Promise<void> {
  await page.locator("#pr-reviewed-request .pr-observed").scrollIntoViewIfNeeded();
}

export async function settledOption(page: Playwright.Page): Promise<void> {
  await page.locator("#bg-outcome").scrollIntoViewIfNeeded();
}

export async function settledOptionHover(page: Playwright.Page): Promise<void> {
  await page.locator("#bg-outcome .lf-settled").click();
  await page.locator("#bg-outcome-door").hover();
  await settle(page);
}

export async function intoTheBody(page: Playwright.Page): Promise<void> {
  await page.evaluate(() => {
    scrollTo(0, 2 * innerHeight);
  });
}

export async function planCaveat(page: Playwright.Page): Promise<void> {
  await page.locator("#plan-invoices").evaluate((node) => {
    node.scrollIntoView({ block: "center" });
  });
}

export async function frameEdges(page: Playwright.Page): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Page & layout", { exact: true })
    .click();
  await settle(page);
  await page.locator("#bg-frame-edges").evaluate((el) => {
    el.scrollIntoView({ block: "start" });
  });
}

export async function galleryMetrics(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  await page.locator("#bg-metrics-and-chart").scrollIntoViewIfNeeded();
}

export async function chartPreview(page: Playwright.Page): Promise<void> {
  await galleryMetrics(page);
  const chart = page.locator("#bg-chart");
  await chart.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
  });
  const run = chart
    .locator('[data-lf-plot="x-axis tick label"] text')
    .getByText("2", { exact: true });
  const value = chart
    .locator('[data-lf-plot="y-axis tick label"] text')
    .getByText("6", { exact: true });
  const x = assertPresent(await run.boundingBox());
  const y = assertPresent(await value.boundingBox());
  const atX = x.x + x.width / 2;
  const atY = y.y + y.height / 2;
  await page.mouse.move(atX - 8, atY);
  await page.mouse.move(atX, atY);
  await restPastDwell(page);
}

export async function chartPointAim(page: Playwright.Page): Promise<void> {
  await chartPreview(page);
  await page.keyboard.down("Alt");
  await settle(page);
}

export async function tableRowAim(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#finding-labels > td").first().hover();
  await page.keyboard.down("Alt");
  await ctx.expect(page.locator("#finding-labels[data-lf-aimed]")).toHaveCount(1);
  await settle(page);
}

export async function tableRowFocus(page: Playwright.Page): Promise<void> {
  await page.locator("#finding-error").focus();
  await page.keyboard.press("ArrowDown");
  await settle(page);
}

export async function galleryPlans(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  await page.locator("#bg-plans-and-history").scrollIntoViewIfNeeded();
}

export async function galleryDrawing(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  await page.locator("#bg-drawing-figure").scrollIntoViewIfNeeded();
}

export async function drawingPartAim(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await galleryDrawing(page);
  const frame = page.locator("#bg-drawing-after > .frame");
  const box = assertPresent(await frame.boundingBox());
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.93);
  await page.keyboard.down("Alt");
  await ctx.expect(page.locator("#bg-drawing-figure [data-lf-aimed]")).toHaveCount(1);
  await settle(page);
}

export async function galleryAskFigure(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  await settle(page);
  await page.locator("#bg-across-ask").evaluate((el) => {
    el.scrollIntoView({ block: "start" });
  });
}

export async function themeHierarchy(page: Playwright.Page): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Page & layout", { exact: true })
    .click();
  await settle(page);
  const summary = page.locator("#bg-theme-support summary");
  let focused = false;
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Tab");
    if (await summary.evaluate((el) => el.matches(":focus"))) {
      focused = true;
      break;
    }
  }
  if (!focused) throw new Error("Tab did not reach the supporting disclosure");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    Boolean(document.querySelector<HTMLDetailsElement>("#bg-theme-support")?.open),
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => !document.querySelector<HTMLDetailsElement>("#bg-theme-support")?.open,
  );
  // The disclosure's closing queues a pass of the margin's layout, which writes the
  // scroll offset into each carrier's place. A pass that lands after the scroll below
  // writes the same places with the new offset, which the styles read as moved rows.
  await settle(page);
  await page.locator("#bg-theme-hierarchy").evaluate((el) => {
    el.scrollIntoView({ block: "start" });
  });
}

export async function themeElements(page: Playwright.Page): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Page & layout", { exact: true })
    .click();
  await page.locator("#bg-theme-elements").evaluate((el) => {
    el.scrollIntoView({ block: "start" });
  });
  await page.locator('[popovertarget="bg-theme-popup"]').press("Enter");
  await page.locator("#bg-theme-slider input").focus();
  await settle(page);
}

export async function wideSchedule(page: Playwright.Page): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Page & layout", { exact: true })
    .click();
  await page.locator("#bg-margin-layer-figure").scrollIntoViewIfNeeded();
  await settle(page);
}

export async function widePassage(page: Playwright.Page): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Threads", { exact: true })
    .click();
  await page.locator("#bg-wide-passage").evaluate((el) => {
    el.scrollIntoView({ block: "center" });
  });
  await page.keyboard.press("/");
  await page.keyboard.insertText('"keep the active card"');
  await page.keyboard.press("Enter");
  await page.locator(".lf-response-control").waitFor({ state: "visible" });
}

export async function multilinePassage(page: Playwright.Page): Promise<void> {
  await page
    .locator('#bg-gallery-tabs [role="tab"]')
    .getByText("Threads", { exact: true })
    .click();
  await page.locator("#bg-wide-passage").evaluate((el) => {
    el.scrollIntoView({ block: "center" });
  });
  const [first, last] = await page.evaluate(() => {
    const walker = document.createTreeWalker(
      document.querySelector("#bg-wide-passage code")!,
      NodeFilter.SHOW_TEXT,
    );
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      if (text.data.includes("Keep")) {
        range.setStart(text, text.data.indexOf("Keep"));
      }
      if (text.data.includes("card")) {
        range.setEnd(text, text.data.indexOf("card") + 4);
      }
    }
    const fragments = [...range.getClientRects()].filter((r) => r.width && r.height);
    const a = fragments[0]!;
    const b = fragments.at(-1)!;
    return [
      { left: a.left, top: a.top, height: a.height },
      { right: b.right, top: b.top, height: b.height },
    ] as const;
  });
  await page.mouse.move(first.left + 1, first.top + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.right - 1, last.top + last.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.locator(".lf-response-control").waitFor({ state: "visible" });
}

export async function contentsByKeyboard(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("Tab");
  await page.locator("lf-toc li:not(.lf-toc-start) a").first().focus();
}

export async function contentsMarks(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const toggle = page.locator("lf-toc .lf-toc-toggle");
  if (await toggle.isVisible()) {
    await toggle.click();
    await ctx.expect(page.locator("lf-toc details")).toHaveAttribute("open", "");
  }
  await settle(page);
}

export async function contentsMarksChanges(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await contentsMarks(page, ctx);
  for (const key of ["g", "Shift+V", "v"]) {
    await page.keyboard.press(key);
  }
  await ctx.expect(page.locator(".lf-change-bar").first()).toBeAttached();
  await settle(page);
}

export async function topicContents(page: Playwright.Page): Promise<void> {
  await page
    .locator("#bg-gallery-tabs")
    .getByRole("tab", { name: "Page & layout", exact: true })
    .click();
  await page.locator("#bg-view-holder").scrollIntoViewIfNeeded();
  const sample = page.locator("#bg-topic-contents");
  await sample.scrollIntoViewIfNeeded();
  await page.evaluate(
    () =>
      (
        document.getElementById("bg-topic-contents") as unknown as {
          readonly ready?: Promise<unknown>;
        }
      ).ready,
  );
}

export async function wrappedTabs(page: Playwright.Page): Promise<void> {
  await page
    .locator("#bg-gallery-tabs")
    .getByRole("tab", { name: "Page & layout", exact: true })
    .click();
  await page
    .locator("#bg-rollout-tabs [role=tablist]")
    .first()
    .scrollIntoViewIfNeeded();
  await scrollSettled(page);
}

export async function widgetInlineHints(page: Playwright.Page): Promise<void> {
  await page.locator("#bg-widget-shortcut-hints").scrollIntoViewIfNeeded();
  await page.keyboard.press("Tab");
  await page.locator("#bg-local-shortcuts").focus();
}

export async function draftEdit(page: Playwright.Page): Promise<void> {
  await page.locator('#rn-cli [data-lf-draft-action="edit"]').click();
  await page.keyboard.press("Tab");
  await page.locator("#rn-cli .lf-draft-edit").focus();
}

export async function galleryDraftEdit(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator('#bg-draft [data-lf-draft-action="edit"]').click();
  await page.keyboard.press("ControlOrMeta+End");
  await ctx.expect(page.locator("#bg-draft .lf-draft-edit")).toBeFocused();
}

export async function draftLongEdit(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator('#rn-cli [data-lf-draft-action="edit"]').click();
  await page.keyboard.press("ControlOrMeta+a");
  const lines = Array.from(
    { length: 60 },
    (_, i) => `Line ${i}: The **release note** remains \`editable\`.`,
  ).join("\n");
  await page.keyboard.insertText(lines);
  await page.keyboard.press("ControlOrMeta+Enter");
  await ctx.expect(page.locator("#rn-cli .lf-draft-edit")).toHaveCount(0);
  const body = page.locator("#rn-cli .lf-draft-body");
  await ctx.expect(body).toContainText("Line 59:");
  const point = await stateDrivesInPage.call("charMiddle", body, "Line 30:", 3);
  await page.evaluate((y: number) => {
    window.scrollBy(0, y - 350);
  }, point[1]);
  await scrollSettled(page);
  await page.keyboard.down("ControlOrMeta");
  try {
    const [mx, my] = await stateDrivesInPage.call("charMiddle", body, "Line 30:", 3);
    await page.mouse.click(mx, my);
  } finally {
    await page.keyboard.up("ControlOrMeta");
  }
  await ctx.expect(page.locator("#rn-cli .lf-draft-edit")).toBeFocused();
}

export async function draftTyping(page: Playwright.Page): Promise<void> {
  await page.locator('#ledger-cargo [data-lf-draft-action="edit"]').click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Pasted.");
  await settle(page);
}

export async function draftHover(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#rn-cli .lf-draft-body").hover();
  await ctx.expect(page.locator("#rn-cli .lf-draft-tools")).toHaveCSS("opacity", "1");
}

export async function draftAim(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await draftHover(page, ctx);
  await page.keyboard.down("Alt");
  await ctx.expect(page.locator("#rn-cli[data-lf-aimed]")).toHaveCount(1);
  await settle(page);
}

export async function playgroundControls(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("Tab");
  // A changed setting makes drawer.js replay the drawer, so the still only focuses it.
  await page.getByRole("slider", { name: "Opening time" }).focus();
  await page.locator("#feel > form").first().scrollIntoViewIfNeeded();
}

/** The aim on a setting, by its legend, which its fill reaches over. */
export async function playgroundSettingAim(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#focus-model > legend").hover({ position: { x: 4, y: 4 } });
  await page.keyboard.down("Alt");
  await ctx.expect(page.locator("#focus-model[data-lf-aimed]")).toHaveCount(1);
  await settle(page);
}

export async function playgroundOptionTip(page: Playwright.Page): Promise<void> {
  await page.locator("#focus-model-brackets, #priority-high").first().hover();
  await restPastDwell(page);
}

/** The pointer on a preset that turns some options on and leaves one that is on already. */
export async function playgroundPresetAimed(page: Playwright.Page): Promise<void> {
  await page.locator("#preset-contrast").hover();
  await restPastDwell(page);
}

/** A playground's form sent, its button and instruction in the look of a choice,
 *  and the server's count of questions on Leaf's icon.
 *  The mouse presses the button where it stands: Playwright's own click first scrolls
 *  the form, by a distance that differs between two WebKit builds. */
export async function playgroundSent(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const box = assertPresent(
    await page.getByRole("button", { name: "Build query" }).boundingBox(),
  );
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await ctx
    .expect(page.locator("lf-playground"))
    .toHaveAttribute("data-lf-playground-chosen", /./);
  await ctx.expect(page.locator(".lf-fp-badge[data-lf-shown]")).toBeVisible();
}

/** A press that sends nothing, since one of the form's settings has no answer. */
export async function playgroundHeldBack(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const quiz = page.locator("#quiz");
  await quiz.getByLabel("False").first().check();
  await quiz.locator("button").last().click();
  await ctx.expect(page.locator(".lf-preview")).toBeVisible();
  await page.mouse.move(0, 0);
  await settle(page);
}

/** A playground sent on one preset and then reset, showing the edited button's ringed
 *  corner mark and the sent marks on the previously sent preset and radio options. */
export async function playgroundEdited(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const pg = page.locator("#focus-playground");
  await pg.scrollIntoViewIfNeeded();
  await page.locator("#preset-brackets").click();
  const send = pg.locator("[data-lf-playground-submit]");
  await send.click();
  await ctx.expect(send).toHaveAttribute("data-lf-playground-submit", "chosen");
  await pg.locator('button[type="reset"]').click();
  await ctx.expect(send).toHaveAttribute("data-lf-playground-submit", "edited");
  await pg.locator(":scope > form:first-of-type").evaluate((form) => {
    form.scrollTop = 0;
  });
  await page.mouse.move(0, 0);
  await settle(page);
}

export async function playgroundTallStage(page: Playwright.Page): Promise<void> {
  const choice = page.locator("#alert-board label:has(> input[type=radio])").last();
  await choice.scrollIntoViewIfNeeded();
  await choice.getByRole("radio").click();
  await page.mouse.move(0, 0);
}

export async function pageEnd(page: Playwright.Page): Promise<void> {
  await page.evaluate(() => {
    scrollTo(0, document.scrollingElement!.scrollHeight);
  });
}

export async function traceControls(page: Playwright.Page): Promise<void> {
  await page.waitForFunction(() =>
    Boolean(document.querySelector("#release-trace .lf-trace-action")?.textContent),
  );
  await page.locator("#release-trace .lf-trace-bookmark-list").evaluate((moments) => {
    moments.scrollIntoView({ block: "start" });
  });
}

export async function traceOptions(page: Playwright.Page): Promise<void> {
  await traceControls(page);
  const trace = page.locator("#release-trace");
  await trace.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await trace.getByRole("button", { name: "Recording options", exact: true }).click();
}

export async function traceComparison(page: Playwright.Page): Promise<void> {
  await page.getByRole("radio", { name: "Before the fix", exact: true }).click();
  await page
    .locator("#fix-before")
    .getByRole("button", { name: "Screenshot attached", exact: false })
    .click();
  await page.waitForFunction(() =>
    Boolean(document.querySelector("#fix-before .lf-trace-action")?.textContent),
  );
  await page.locator("#fix-compare").evaluate((node) => {
    node.scrollIntoView({ block: "start" });
  });
}

export async function filmInspector(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.getByRole("button", { name: "Inspect next element", exact: true }).click();
  await ctx.expect(page.locator("#merge-film .film-inspect")).toBeVisible();
  await page.mouse.move(0, 0);
  await page.locator("#merge-film .film-stage").evaluate((node) => {
    node.scrollIntoView({ block: "center" });
  });
}

export async function liveSampleEmbedded(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  const sample = page.locator("#bg-live-sample");
  // As a reader scrolling toward it brings it, half a window below the window, where
  // its page starts and takes its height before they reach it.
  await sample.evaluate((el) => {
    scrollBy(0, el.getBoundingClientRect().top - 1.5 * innerHeight);
  });
  await ctx.expect(sample).toHaveAttribute("data-lf-load-state", "ready");
  await sample.scrollIntoViewIfNeeded();
  await ctx
    .expect(sample.frameLocator("iframe").locator("#bg-live-sample-copy"))
    .toBeVisible();
}

export async function liveSamplePointed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await liveSampleEmbedded(page, ctx);
  await page.locator("#bg-live-sample iframe").hover();
}

export async function liveSampleFailed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.route("**/api/samples", (route) => route.abort());
  await page.getByRole("tab", { name: "Page & layout", exact: true }).click();
  const sample = page.locator("#bg-live-sample");
  await sample.scrollIntoViewIfNeeded();
  await ctx.expect(sample).toHaveAttribute("data-lf-load-state", "failed");
  await page.mouse.move(0, 0);
}

export async function galleryComparison(page: Playwright.Page): Promise<void> {
  await page
    .locator("#bg-gallery-tabs")
    .getByRole("tab", { name: "Page & layout", exact: true })
    .click();
  await page.locator("#bg-neutral-comparison").scrollIntoViewIfNeeded();
}

export async function interactiveSample(page: Playwright.Page): Promise<void> {
  await page.locator("#bg-inline-sample").scrollIntoViewIfNeeded();
}

export async function liveSampleFullView(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await liveSamplePointed(page, ctx);
  const sample = page.locator("#bg-live-sample");
  await sample.getByRole("button", { name: "Expand", exact: true }).click();
  await ctx
    .expect(sample.getByRole("dialog", { name: "practice release note" }))
    .toBeVisible();
}

export async function traceImageByKeyboard(page: Playwright.Page): Promise<void> {
  await traceControls(page);
  await page.keyboard.press("Tab");
  await page.locator("#release-trace .lf-trace-image-viewport").focus();
}

export async function traceTimelineByKeyboard(page: Playwright.Page): Promise<void> {
  await traceControls(page);
  await page.keyboard.press("Tab");
  const trace = page.locator("#release-trace");
  await trace.getByRole("group", { name: "Recording timeline", exact: true }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await page.waitForFunction(() =>
    Boolean(document.activeElement?.matches("#release-trace .lf-trace-timeline")),
  );
}

export async function authoredTimelineStep(page: Playwright.Page): Promise<void> {
  await page.locator("#race .lf-timeline-step").first().click();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
}

export async function deckCardByKeyboard(page: Playwright.Page): Promise<void> {
  await keyboardModality(page);
  await page.keyboard.press("q");
  await settle(page);
}
