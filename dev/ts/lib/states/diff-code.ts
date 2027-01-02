/**
 * State drivers for code listings, diffs, worktrees, diagrams, tables, disclosures, and panes.
 */
import type * as Playwright from "playwright-core";
import { scrollSettled, settle, textField } from "../browser.ts";
import type { DriveContext } from "../visits.ts";
import {
  assertPresent,
  keyboardModality,
  LONG_DRAFT,
  stateDrivesInPage,
} from "./helpers.ts";

export async function worktreeCasesOpen(page: Playwright.Page): Promise<void> {
  await page.locator("#worktree-example-cases > summary").click();
  await page.locator("#worktree-example-single-case").scrollIntoViewIfNeeded();
}

export async function worktreeSummaries(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const worktree = page.locator("#worktree-example-worktree-0");
  await worktree.locator(".lf-worktree-summary").click();
  await ctx
    .expect(worktree.locator(".lf-worktree-disclosure"))
    .not.toHaveAttribute("open");
}

export async function capturedSource(page: Playwright.Page): Promise<void> {
  await page
    .locator("#bg-gallery-tabs")
    .getByRole("tab", { name: "Data & work", exact: true })
    .click();
  await page.locator("#bg-source-captures").scrollIntoViewIfNeeded();
}

export async function longSourceSelected(page: Playwright.Page): Promise<void> {
  await page.locator("#pr-prepared-diff-evidence > summary").click();
  const pre = page.locator("#pr-prepared-diff-source pre");
  await pre.scrollIntoViewIfNeeded();
  await pre.evaluate((el) => {
    el.scrollTop = 2400;
  });
  await scrollSettled(page, "#pr-prepared-diff-source pre");
  const [start, end] = await pre.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const at = (words: string) => {
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        const index = text.data.indexOf(words);
        if (index < 0) continue;
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + words.length);
        const r = range.getBoundingClientRect();
        return { left: r.left, top: r.top, height: r.height };
      }
      throw new Error(`missing text ${words}`);
    };
    return [at("from_slice"), at("stream")] as const;
  });
  await page.mouse.move(start.left + 1, start.top + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.left + 1, end.top + end.height / 2, { steps: 6 });
  await page.mouse.up();
}

export async function capturedSourceByKeyboard(page: Playwright.Page): Promise<void> {
  await capturedSource(page);
  await keyboardModality(page);
  await page.locator("#bg-source-live .lf-text-document-listing > pre").focus();
}

export async function capturedSourceCopyByKeyboard(
  page: Playwright.Page,
): Promise<void> {
  await capturedSourceByKeyboard(page);
  await page.keyboard.press("Tab");
}

export async function nativeCode(page: Playwright.Page): Promise<void> {
  await page
    .locator("#bg-gallery-tabs")
    .getByRole("tab", { name: "Page & layout", exact: true })
    .click();
  await page.locator("#bg-javascript-code").scrollIntoViewIfNeeded();
}

export async function annotatedCode(page: Playwright.Page): Promise<void> {
  await nativeCode(page);
  await page.locator("#bg-annotated-code").scrollIntoViewIfNeeded();
}

export async function nativeCodeCopyHover(page: Playwright.Page): Promise<void> {
  await nativeCode(page);
  await page.locator("#bg-javascript-code").hover();
}

export async function markdownPreviewScrolled(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page
    .locator("#bg-gallery-tabs")
    .getByRole("tab", { name: "Data & work", exact: true })
    .click();
  await page.locator("#bg-document-previews").scrollIntoViewIfNeeded();
  const viewer = page.locator("#bg-markdown-preview");
  await viewer.scrollIntoViewIfNeeded();
  await viewer.getByRole("tab", { name: "Preview", exact: true }).click();
  await page.keyboard.press("Tab");
  const panel = "#bg-markdown-preview--preview";
  await ctx.expect(page.locator(panel)).toBeFocused();
  await page.keyboard.press("PageDown");
  await page.waitForFunction(
    (selector: string) => (document.querySelector(selector)?.scrollTop ?? 0) > 0,
    panel,
  );
  await scrollSettled(page, panel);
}

export async function dynamicRequestPreview(page: Playwright.Page): Promise<void> {
  await page.locator(".source-details").first().locator("summary").click();
  await page.locator("#leaf-request-document").scrollIntoViewIfNeeded();
}

export async function diffFilter(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const field = page
    .locator("#pr-exact-patch")
    .getByRole("searchbox", { name: "Find a file" });
  await field.scrollIntoViewIfNeeded();
  await page.keyboard.press("Tab");
  await field.fill("no-match");
  await ctx.expect(field).toHaveValue("no-match");
  await settle(page);
}

export async function diffSeparator(page: Playwright.Page): Promise<void> {
  await page.locator("#pr-key-hunk [data-separator]").first().scrollIntoViewIfNeeded();
  await settle(page);
}

export async function diffFileComment(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const files = page.locator("#pr-exact-patch .lf-diff-file");
  const longest = await files.evaluateAll((els) => {
    const size = (file: Element) =>
      [
        ...(file.querySelector(".lf-diff-head")?.textContent ?? "").matchAll(
          /[+\u2212-](\d+)/g,
        ),
      ].reduce((sum, [, n]) => sum + Number(n), 0);
    return els.indexOf(els.reduce((a, b) => (size(b) > size(a) ? b : a)));
  });
  const file = files.nth(longest);
  await file.locator(".lf-diff-head").click();
  await file.locator(".lf-diff-line").first().waitFor();
  await file.evaluate((el) => {
    scrollTo(0, scrollY + el.getBoundingClientRect().top - 80);
  });
  await scrollSettled(page);
  await file.locator(".lf-diff-file-comment").click();
  await ctx
    .expect(
      page.locator(".lf-anchored-comment-box .lf-anchored-comment-box-draft leaf-text"),
    )
    .toBeFocused();
  await settle(page);
}

export async function callTree(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Calls in one function", exact: true }).click();
  const widget = page.locator("#pr-call-diagram");
  await widget.scrollIntoViewIfNeeded();
  await widget.getByRole("link").first().focus();
}

export async function diagramFlow(page: Playwright.Page): Promise<void> {
  await page.locator("#pr-flow-diagram").scrollIntoViewIfNeeded();
}

export async function diagramShapeComment(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await diagramFlow(page);
  await page.locator('#pr-flow-diagram g[data-id="Unified"]').click({
    modifiers: ["Alt"],
  });
  await ctx
    .expect(page.locator("#lf-anchored-comment-box-quote"))
    .toHaveText("§ diagram · + unified diff");
}

export async function codeNote(page: Playwright.Page): Promise<void> {
  await page
    .locator("lf-code .lf-code-source lf-note")
    .first()
    .evaluate((note) => {
      note.scrollIntoView({ block: "center" });
    });
}

export async function codeCopyByPointer(page: Playwright.Page): Promise<void> {
  await codeNote(page);
  await page.locator("lf-code .lf-code-source").first().hover();
}

export async function codeCopyByKeyboard(page: Playwright.Page): Promise<void> {
  await codeNote(page);
  // After `scrollIntoView`, Chromium's Tab continues from the view but Firefox's from the
  // top of the document, which scrolls the block away; Shift only marks keyboard modality.
  await page.keyboard.press("Shift");
  await page
    .locator("lf-code")
    .first()
    .getByRole("button", { name: "Copy code" })
    .focus();
}

export async function diffAuthorNotes(page: Playwright.Page): Promise<void> {
  await page.locator("#dfg-scroll").scrollIntoViewIfNeeded();
}

export async function diffPathByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const filePath = "plugins/worktrunk/skills/worktrunk/reference/config.md";
  const head = page
    .locator("#pr-exact-patch .lf-diff-head")
    .filter({ hasText: filePath });
  await head.scrollIntoViewIfNeeded();
  await head.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await ctx.expect(head).toBeFocused();
}

export async function diffSourceByPointer(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const source = page.locator("#dfg-scroll code[data-code]");
  await source.scrollIntoViewIfNeeded();
  await source.click({ position: { x: 150, y: 10 } });
  await ctx.expect(source).toBeFocused();
  await page.mouse.move(0, 0);
}

export async function diffSourceByKeyboard(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await diffSourceByPointer(page, ctx);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const source = page.locator("#dfg-scroll code[data-code]");
  await ctx.expect(source).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(
    () => (document.querySelector("#dfg-scroll code[data-code]")?.scrollLeft ?? 0) > 0,
  );
}

export async function diffLongLines(page: Playwright.Page): Promise<void> {
  await page.locator("#dfg-wrap").evaluate((diff) => {
    diff.scrollIntoView({ block: "start" });
  });
}

export async function diffFileReply(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const threads = page
    .frameLocator("#dfg-sample iframe")
    .locator("#dfg-patch .lf-page-thread");
  await ctx.expect(threads).toHaveCount(2);
  const field = textField(threads.first(), "Reply", { exact: true });
  await field.click();
  await page.keyboard.insertText(
    "Keep the file conversations clear while this reply is drafted.",
  );
}

export async function diffMovedReply(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await diffFileReply(page, ctx);
  const sample = page.frameLocator("#dfg-sample iframe");
  const diff = sample.locator("#dfg-patch");
  await stateDrivesInPage.call("moveOutlets", diff);
  await ctx.expect(diff.locator(".lf-page-thread")).toHaveCount(0);
  await settle(page);
}

export async function diffFileResolvedClosed(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const diff = page.frameLocator("#dfg-sample iframe").locator("#dfg-patch");
  const resolve = diff.getByRole("button", { name: "Resolve thread", exact: true });
  await ctx.expect(resolve).toHaveCount(2);
  for (const remaining of [1, 0]) {
    await resolve.first().click();
    await ctx.expect(resolve).toHaveCount(remaining);
  }
  await page.mouse.move(0, 0);
}

export async function diffFileResolved(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await diffFileResolvedClosed(page, ctx);
  const resolved = page
    .frameLocator("#dfg-sample iframe")
    .locator("#dfg-patch .lf-diff-thread-outlet details.lf-resolved-threads");
  await ctx.expect(resolved).toHaveCount(1);
  await resolved.locator(":scope > summary").click();
  await ctx.expect(resolved).toHaveAttribute("open", "");
}

export async function diffLineThreads(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const diff = page.locator("#dfg-lines");
  await ctx.expect(diff.locator(".lf-page-thread")).toHaveCount(2);
  await diff.evaluate((el) => {
    el.scrollIntoView({ block: "start" });
  });
  await page.mouse.move(0, 0);
  await settle(page);
}

export async function diffLineComment(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await diffLineThreads(page, ctx);
  // Clear of the panel at the window's foot, which would keep the box from a seat under it
  // (`annotations/composing/box.js`, `admits`).
  await page
    .locator("#dfg-lines .lf-page-thread", { hasText: "nothing caps it" })
    .evaluate((thread) => {
      scrollBy(0, thread.getBoundingClientRect().top - 120);
    });
  await scrollSettled(page);
  const number = page
    .locator("#dfg-lines")
    .getByRole("button", { name: "Comment on src/sync/retry.py · new line 16" });
  await number.locator("..").hover();
  await number.click();
  const box = page.locator("#dfg-lines .lf-diff-thread-outlet .lf-response-control");
  await ctx.expect(box).toBeFocused();
  await page.keyboard.insertText(LONG_DRAFT);
  await page.mouse.move(0, 0);
  await settle(page);
}

export async function diffLineThreadWalked(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await diffLineThreads(page, ctx);
  await page.locator("#dfg-lines-guide").click();
  // Park the pointer: the walk scrolls the card's first message head to end where the
  // click left it, and on that edge Chromium's hover and `elementFromPoint` round the
  // pointer into different boxes, which `settle` waits forever to see agree.
  await page.mouse.move(0, 0);
  const thread = page.locator("#dfg-lines .lf-page-thread", {
    hasText: "nothing caps it",
  });
  for (let i = 0; i < 3; i += 1) {
    await page.keyboard.press("t");
    if (await thread.evaluate((t) => t.matches(":focus-visible"))) break;
  }
  await ctx
    .expect(page.locator("#dfg-lines .lf-page-thread:focus-visible"))
    .toHaveCount(1);
  await settle(page);
}

export async function diffLineAnchoredCommentBox(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const diff = page.locator("#pr-exact-patch");
  const head = diff.locator("summary").first();
  await head.scrollIntoViewIfNeeded();
  await head.click();
  const comment = diff.locator(".lf-diff-line-comment").first();
  await comment.locator("..").hover();
  await comment.click();
  await ctx.expect(diff.locator(".lf-response-control")).toBeVisible();
}

export async function codeSourceByTouch(page: Playwright.Page): Promise<void> {
  await codeNote(page);
  await page
    .locator("lf-code .lf-code-source")
    .first()
    .tap({ position: { x: 60, y: 20 } });
}

export async function paneFocused(page: Playwright.Page): Promise<void> {
  await page.keyboard.press("Tab");
  await page.locator("#sort-source").focus();
}

const overNoteCutByPane = async (page: Playwright.Page): Promise<void> => {
  await page.locator("#sort-source").evaluate((source) => {
    const note = document.getElementById("sort-source-note")!;
    source.scrollTop +=
      note.getBoundingClientRect().top - source.getBoundingClientRect().top + 24;
  });
  const box = assertPresent(await page.locator("#sort-source").boundingBox());
  await page.mouse.move(box.x + 120, box.y + 20);
};

export async function aimCutByPane(page: Playwright.Page): Promise<void> {
  await overNoteCutByPane(page);
  await page.keyboard.down("Alt");
  await page.waitForFunction(
    () =>
      document.getElementById("sort-source-note")?.hasAttribute("data-lf-aimed") ??
      false,
  );
}

export async function designLabelCutByPane(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await overNoteCutByPane(page);
  await page.keyboard.press("l");
  await ctx.expect(page.locator(".lf-inspect-tag")).toContainText("sort-source-note");
}

export async function breakoutCaptionsScrolled(page: Playwright.Page): Promise<void> {
  await page.locator("table").evaluateAll((tables) => {
    for (const table of tables) {
      const htmlTable = table as HTMLTableElement;
      htmlTable.scrollLeft =
        htmlTable.dir === "rtl" ? -htmlTable.scrollWidth : htmlTable.scrollWidth;
    }
  });
  await settle(page);
}

export async function tableScrolledSideways(page: Playwright.Page): Promise<void> {
  await page.locator("#security-deep-record > summary").click();
  const table = page.locator("#security-vendor-table");
  await table.evaluate((el) => {
    el.scrollIntoView({ block: "center" });
    el.scrollLeft = el.scrollWidth;
  });
  await scrollSettled(page, "#security-vendor-table", "x");
  if (!(await table.evaluate((el) => el.hasAttribute("data-lf-more-before")))) {
    throw new Error("the table fits this window, so it has no far end to scroll to");
  }
}

export async function stepsInView(page: Playwright.Page): Promise<void> {
  await page.locator("#security-contract-list").scrollIntoViewIfNeeded();
}

export async function deepRecordOpen(page: Playwright.Page): Promise<void> {
  await page.locator("#security-deep-record > summary").click();
  await page.locator("#security-states").scrollIntoViewIfNeeded();
}

export async function disclosuresInView(page: Playwright.Page): Promise<void> {
  await page.locator("#security-source-disclosure").scrollIntoViewIfNeeded();
}

export async function securityFlow(page: Playwright.Page): Promise<void> {
  await page.locator("#security-before-flow").scrollIntoViewIfNeeded();
}

export async function pageDisclosure(page: Playwright.Page): Promise<void> {
  await page.locator("#incident-cause-key").scrollIntoViewIfNeeded();
}

export async function hubWorkers(page: Playwright.Page): Promise<void> {
  await page.locator("#w-1 summary:has(.atlas-worker-state)").click();
  await page.locator("#tree-w-1").scrollIntoViewIfNeeded();
}

export async function codeReaderFeedback(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "Comment on the code" }).click();
  await settle(page);
  await page.locator("#code-reader-feedback").scrollIntoViewIfNeeded();
}
