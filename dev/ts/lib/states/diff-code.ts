/**
 * State drivers for code listings, diffs, worktrees, diagrams, tables, disclosures, and panes.
 */
import type * as Playwright from "playwright-core";
import { asBrowserFn, textField } from "../browser.ts";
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

export async function longSourceSelected(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#pr-prepared-diff-evidence > summary").click();
  const pre = page.locator("#pr-prepared-diff-source pre");
  await pre.scrollIntoViewIfNeeded();
  await pre.evaluate(asBrowserFn("pre => { pre.scrollTop = 2400; }"));
  await ctx.scrollSettled("#pr-prepared-diff-source pre");
  const [start, end] = (await pre.evaluate(
    asBrowserFn(`pre => {
    const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
    const at = (words) => {
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const index = node.data.indexOf(words);
        if (index < 0) continue;
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + words.length);
        return range.getBoundingClientRect().toJSON();
      }
    };
    return [at('from_slice'), at('stream')];
  }`),
  )) as [
    { readonly left: number; readonly top: number; readonly height: number },
    { readonly left: number; readonly top: number; readonly height: number },
  ];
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
    asBrowserFn("selector => document.querySelector(selector).scrollTop > 0"),
    panel,
  );
  await ctx.scrollSettled(panel);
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
    .getByRole("searchbox", { name: "Filter diff files" });
  await field.scrollIntoViewIfNeeded();
  await page.keyboard.press("Tab");
  await field.fill("no-match");
  await ctx.expect(field).toHaveValue("no-match");
  await ctx.settle();
}

export async function diffSeparator(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#pr-key-hunk [data-separator]").first().scrollIntoViewIfNeeded();
  await ctx.settle();
}

export async function diffFileComment(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  const files = page.locator("#pr-exact-patch .lf-diff-file");
  const longest = (await files.evaluateAll(
    asBrowserFn(`files => {
      const size = (file) => [...file.querySelector('.lf-diff-head').textContent
        .matchAll(/[+\\u2212-](\\d+)/g)].reduce((sum, [, n]) => sum + +n, 0);
      return files.indexOf(files.reduce((a, b) => (size(b) > size(a) ? b : a)));
    }`),
  )) as number;
  const file = files.nth(longest);
  await file.locator(".lf-diff-head").click();
  await file.locator(".lf-diff-line").first().waitFor();
  await file.evaluate(
    asBrowserFn("file => scrollTo(0, scrollY + file.getBoundingClientRect().top - 80)"),
  );
  await ctx.scrollSettled();
  await file.locator(".lf-diff-file-comment").click();
  await ctx
    .expect(
      page.locator(".lf-anchored-comment-box .lf-anchored-comment-box-draft leaf-text"),
    )
    .toBeFocused();
  await ctx.settle();
}

export async function callTree(page: Playwright.Page): Promise<void> {
  await page.getByRole("tab", { name: "CallDiff", exact: true }).click();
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
    .evaluate(asBrowserFn("note => note.scrollIntoView({block: 'center'})"));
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
    "document.querySelector('#dfg-scroll code[data-code]').scrollLeft > 0",
  );
}

export async function diffLongLines(page: Playwright.Page): Promise<void> {
  await page
    .locator("#dfg-wrap")
    .evaluate(asBrowserFn("diff => diff.scrollIntoView({block: 'start'})"));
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
  await ctx.run(stateDrivesInPage.call("moveOutlets", diff));
  await ctx.expect(diff.locator(".lf-page-thread")).toHaveCount(0);
  await ctx.settle();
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
  await diff.evaluate(asBrowserFn("diff => diff.scrollIntoView({block: 'start'})"));
  await page.mouse.move(0, 0);
  await ctx.settle();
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
    .evaluate(
      asBrowserFn("thread => scrollBy(0, thread.getBoundingClientRect().top - 120)"),
    );
  await ctx.scrollSettled();
  const number = page
    .locator("#dfg-lines")
    .getByRole("button", { name: "Comment on src/sync/retry.py · new line 16" });
  await number.locator("..").hover();
  await number.click();
  const box = page.locator("#dfg-lines .lf-diff-thread-outlet .lf-response-control");
  await ctx.expect(box).toBeFocused();
  await page.keyboard.insertText(LONG_DRAFT);
  await page.mouse.move(0, 0);
  await ctx.settle();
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
    if (await thread.evaluate(asBrowserFn("t => t.matches(':focus-visible')"))) break;
  }
  await ctx
    .expect(page.locator("#dfg-lines .lf-page-thread:focus-visible"))
    .toHaveCount(1);
  await ctx.settle();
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
  await page.locator("#sort-source").evaluate(
    asBrowserFn(`source => {
      const note = document.getElementById('sort-source-note');
      source.scrollTop += note.getBoundingClientRect().top
        - source.getBoundingClientRect().top + 24;
    }`),
  );
  const box = assertPresent(await page.locator("#sort-source").boundingBox());
  await page.mouse.move(box.x + 120, box.y + 20);
};

export async function aimCutByPane(page: Playwright.Page): Promise<void> {
  await overNoteCutByPane(page);
  await page.keyboard.down("Alt");
  await page.waitForFunction(
    asBrowserFn(
      "() => document.getElementById('sort-source-note')?.hasAttribute('data-lf-aimed')",
    ),
  );
}

export async function designLabelCutByPane(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await overNoteCutByPane(page);
  await page.keyboard.press("l");
  await ctx.expect(page.locator(".lf-inspect")).toContainText("sort-source-note");
}

export async function breakoutCaptionsScrolled(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("table").evaluateAll(
    asBrowserFn(`tables => tables.forEach(table => {
      table.scrollLeft = table.dir === 'rtl' ? -table.scrollWidth : table.scrollWidth;
    })`),
  );
  await ctx.settle();
}

export async function tableScrolledSideways(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.locator("#security-deep-record > summary").click();
  const table = page.locator("#security-vendor-table");
  await table.evaluate(
    asBrowserFn(`table => {
      table.scrollIntoView({block: 'center'});
      table.scrollLeft = table.scrollWidth;
    }`),
  );
  await ctx.scrollSettled("#security-vendor-table", "x");
  if (
    !(await table.evaluate(
      asBrowserFn("table => table.hasAttribute('data-lf-more-before')"),
    ))
  ) {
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

export async function codeReaderFeedback(
  page: Playwright.Page,
  ctx: DriveContext,
): Promise<void> {
  await page.getByRole("tab", { name: "Comment on the code" }).click();
  await ctx.settle();
  await page.locator("#code-reader-feedback").scrollIntoViewIfNeeded();
}
