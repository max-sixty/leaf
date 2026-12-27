/** Touch command menu journeys and panel-field selection offer handoff. */
import type { Page } from "playwright/test";
import {
  PANEL_THREAD,
  panelField,
  selectionField,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import {
  openPage,
  panelControl,
  panelMenu,
  panelSettled,
  rendered,
  resized,
  sending,
} from "../harness/waits.ts";
import { expectDesignMode } from "../browser/aim/helpers.ts";
import { UNDO_PAGE } from "../browser/drawing-helpers.ts";
import { expectPanelOffers } from "../browser/projection/helpers.ts";
import { searchMarked, selectedText } from "../browser/semantic-selection/helpers.ts";

test.use({ watchShifts: false });

const PANEL = ".lf-floating-panel";
const DESIGN_LEGEND = ".lf-legend-box";

const searchMatchBox = (page: Page) =>
  page.evaluate(() => {
    const [marked] = CSS.highlights.get("lf-search-active") ?? [];
    if (!marked) throw new Error("no active search match is painted");
    const live = document.createRange();
    live.setStart(marked.startContainer, marked.startOffset);
    live.setEnd(marked.endContainer, marked.endOffset);
    return live.getBoundingClientRect().toJSON() as DOMRect;
  });

test("a finger reaches the page commands its keys reach", async ({
  browser,
  serve,
}) => {
  const served = await serve(UNDO_PAGE);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await context.clock.install();
  const page = await openPage(await context.newPage(), served.url);
  const host = page.locator(PANEL);
  const row = page.locator(".lf-fp-row");
  const icon = page.locator(".lf-fp-icon");
  const leave = (name: string) => row.locator(`.lf-fp-exit[aria-label="${name}"]`);

  await expectPanelOffers(page, "command:history.undo", false);

  await sending(page, "the pick", () => page.locator("#opt-a").tap());
  await expect(page.locator("lf-option[selected]")).toHaveAttribute("id", "opt-a");
  await expectPanelOffers(page, "command:history.undo");
  await sending(page, "the withdrawal", async () => {
    await (await panelControl(page, "command:history.undo")).tap();
  });
  await expect(host).not.toHaveAttribute("data-lf-open", /./);
  await expect(page.locator("lf-option[selected]")).toHaveAttribute("id", "opt-b");
  expect((await served.readEvents()).at(-1)?.kind).toBe("undo");
  // Expire Undo's 4s hold window (`NOTICE_MS`) so the next tap retires its notice
  // instead of leaving it over the field's status check on a fast run.
  await page.clock.fastForward(4000);
  // The undo reopens the question, since the markup's pick answers nothing.
  await sending(page, "the second pick", () => page.locator("#opt-a").tap());

  for (const [entry, stands, name] of [
    ["command:draw.mode.enter", "html[data-lf-draw-mode]", "Draw"],
    ["command:design.mode.enter", DESIGN_LEGEND, "Design"],
  ] as const) {
    await (await panelControl(page, entry, "annotate")).tap();
    await expect(page.locator(stands).first()).toBeAttached();
    const wayOut = leave(`Exit ${name} mode`);
    await expect(wayOut).toBeVisible();
    await expect(row.locator(".lf-fp-mode")).toHaveText(name);
    await expect(icon).toBeVisible();
    await wayOut.tap();
    await expect(page.locator(stands)).toHaveCount(0);
    await expect(wayOut).toHaveCount(0);
    await expect(icon).toBeVisible();
  }
  await expect(page.locator(".lf-response-control")).toBeHidden();

  await expect(
    (await panelMenu(page, { touch: true })).locator(
      '[data-lf-row="command:history.undo"]',
    ),
  ).toBeVisible();
  await icon.tap();
  await expect(host).not.toHaveAttribute("data-lf-open", /./);

  await (await panelControl(page, "command:design.mode.enter", "annotate")).tap();
  await expect(page.locator(".lf-live")).toHaveText("Design mode.");
  let exitDesign = leave("Exit Design mode");

  await page.locator("#h").tap();
  const response = page.locator(".lf-response-control");
  await expect(response).toBeFocused();
  await writeField(response, "The heading sits too close to the top.");
  await sending(page, "the design comment", () =>
    page.locator(".lf-anchored-comment-box .lf-compose-submit").tap(),
  );
  expect((await served.readEvents()).at(-1)?.["about"]).toBe("design");
  const thread = page.locator(PANEL_THREAD);
  await expect(thread).toBeVisible();
  await page.locator(".lf-fp-close").tap();
  await expect(thread).toHaveCount(0);
  await expectDesignMode(page);
  await expect(page.locator(".lf-inspect")).toBeHidden();

  // On the narrowest phone row the panel's field quotes selected words beside the mode
  // chip and ✕ without overflowing.
  await resized(page, 320, 700);
  const field = panelField(page);
  await page.locator("#h").evaluate((el) => getSelection()!.selectAllChildren(el));
  const comment = selectionField(page);
  await expect(comment).toHaveAttribute("placeholder", /^Comment on “Undo”/);
  await expect(exitDesign).toBeVisible();
  await panelSettled(page, false);
  expect(
    await row.evaluate((el) => el.scrollWidth <= el.clientWidth),
    "the selection's field overflows a 320px row",
  ).toBe(true);
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await expect(comment).toHaveCount(0);
  await expect(field).toHaveAttribute("data-lf-says", "status");
  await expect(exitDesign).toBeVisible();
  await panelSettled(page, false);
  expect(
    await row.evaluate((el) => el.scrollWidth <= el.clientWidth),
    "the mode's way out overflows a 320px row",
  ).toBe(true);
  await page.locator("#h").evaluate((el) => getSelection()!.selectAllChildren(el));
  await comment.tap();
  await expect(response).toBeFocused();
  await expect(exitDesign).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(response).toBeHidden();
  await exitDesign.tap();
  await expectDesignMode(page, false);

  await (await panelControl(page, "command:page.search.open", "navigate")).tap();
  const box = page.getByRole("searchbox", { name: "Search page text" });
  await expect(box).toBeFocused();
  await box.fill("mounts");
  await searchMarked(page, 3);
  const nextMatch = row.getByRole("button", { name: "Next match" });
  await expect(row.getByRole("button", { name: "Previous match" })).toBeVisible();
  expect(
    await row.evaluate((el) => el.scrollWidth <= el.clientWidth),
    "search's steps overflow a 320px row",
  ).toBe(true);
  await nextMatch.tap();
  await expect(page.locator(".lf-live")).toContainText("Match 2 of 3");
  await expect(box).toBeFocused();
  await rendered(page);
  const mark = await searchMatchBox(page);
  await page.touchscreen.tap(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await expect(box).toBeHidden();
  await expect(nextMatch).toBeHidden();
  await expect(comment).toHaveAttribute("placeholder", /“mounts”$/);
  expect(await selectedText(page)).toBe("mounts");
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await expect(comment).toBeHidden();

  // Searching inside Design mode nests over it; searching from Draw mode replaces it.
  await (await panelControl(page, "command:design.mode.enter", "annotate")).tap();
  exitDesign = leave("Exit Design mode");
  await expect(exitDesign).toBeVisible();
  await page.keyboard.press("/");
  await expect(nextMatch).toBeVisible();
  await expect(exitDesign).toHaveCount(0);
  await expect(icon).toBeVisible();
  await leave("Close search").tap();
  await exitDesign.tap();
  await expectDesignMode(page, false);

  await (await panelControl(page, "command:draw.mode.enter", "annotate")).tap();
  await expect(leave("Exit Draw mode")).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.locator("html")).not.toHaveAttribute("data-lf-draw-mode", "");
  await leave("Close search").tap();
  await expect(leave("Exit Draw mode")).toHaveCount(0);

  // Annotations holds Select mode for touch element picking.
  await (await panelControl(page, "command:select.mode.open", "annotate")).tap();
  const cancel = row.locator(":scope > .lf-fp-exit");
  await expect(row.locator(".lf-fp-mode")).toHaveText("Select");
  await expect(cancel).toBeVisible();
  await cancel.tap();
  await expect(cancel).toHaveCount(0);
  await (await panelControl(page, "command:select.mode.open", "annotate")).tap();
  await expect(cancel).toBeVisible();
  await page.locator("#note-cli").tap();
  await expect(response).toBeVisible();
  await expect(cancel).toHaveCount(0);
});

test("the panel field offers selected words to a press alone", async ({
  browser,
  page,
  serve,
}) => {
  const source = leafPage(
    "Offered words",
    '<p id="first">The first passage holds its words.</p>' +
      '<p id="second">A second passage comes after it.</p>',
  );
  const served = await serve(source);
  await openPage(page, served.url);
  const field = panelField(page);
  const offered = selectionField(page);
  const anchored = page.locator(".lf-response-control");

  const select = (target: Page, paragraph: string) =>
    target.locator(paragraph).evaluate((el) => getSelection()!.selectAllChildren(el));

  await select(page, "#first");
  await expect(offered).toHaveAttribute(
    "placeholder",
    "“The first passage holds its words.” · Comment… c",
  );
  await expect(offered).toHaveAttribute("aria-label", "Comment on the selection");
  await page.locator(".lf-fp-icon").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(field).toBeFocused();
  await page.keyboard.type("A page note");
  await expect(field).toHaveJSProperty("value", "A page note");
  await expect(field).toHaveAttribute("aria-label", "Comment on the page");
  await expect(anchored).toBeHidden();

  await page.locator(".lf-fp-icon").focus();
  await select(page, "#first");
  const contextChip = page.locator(".lf-fp-mode");
  await expect(contextChip).toHaveText("Selection");
  await expect(contextChip).toHaveAttribute(
    "title",
    "“The first passage holds its words.”",
  );
  await field.click();
  await expect(anchored).toBeFocused();
  await expect(field).toHaveJSProperty("value", "A page note");
  await expect(contextChip).toHaveText("");

  // Where the open box stands in the field's place, it leaves that place to the field
  // while new words are offered, even if selectionchange precedes the handoff timer.
  const pageMode = await serve(
    source.replace("<body>", '<body data-annotations="page">'),
  );
  const secondPage = await openPage(await browser.newPage(), pageMode.url);
  const secondOffered = selectionField(secondPage);
  const secondAnchored = secondPage.locator(".lf-response-control");
  await select(secondPage, "#first");
  await expect(secondOffered).toBeVisible();
  await secondPage.clock.install({ time: 0 });
  await secondPage.clock.pauseAt(1);
  await secondOffered.click();
  await secondAnchored.focus();
  await secondAnchored.blur();
  await secondPage.evaluate(
    () =>
      new Promise<void>((resolve) => {
        document.addEventListener("selectionchange", () => resolve(), { once: true });
        getSelection()!.selectAllChildren(document.querySelector("#second")!);
      }),
  );
  await secondPage.clock.resume();
  await expect(secondOffered).toHaveAttribute(
    "placeholder",
    "“A second passage comes after it.” · Comment… c",
  );
  await secondOffered.click();
  await expect(secondAnchored).toBeFocused();
  await expect(secondPage.locator("#lf-anchored-comment-box-quote")).toContainText(
    "A second passage",
  );
});
