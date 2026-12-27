/** Docked note fragment landings: following `#note-id` keeps the annotated source
 *  line above `<lf-diff-note>` and `<lf-code>` `<lf-note>` visible below sticky headers
 *  at any wrap count, from desktop through narrow phone viewports, including inside a
 *  nested bounded reading region. */
import type { Page } from "playwright/test";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage } from "../../harness/serve.ts";
import { openPage, rendered, resized, scrollSettled } from "../../harness/waits.ts";

const LONG_SIGNATURE =
  "def reconcile_order_settlement_batch(" +
  "tenant_id: str, warehouse_region: str, ledger_cursor: str, " +
  "max_retry_attempts: int = 3, include_pending_holds: bool = False" +
  ") -> dict[str, int]:";

const lines = (line: (n: number) => string) =>
  Array.from({ length: 80 }, (_, i) => line(i + 1)).join("\n");

const PATCH = `diff --git a/orders/service.py b/orders/service.py
--- a/orders/service.py
+++ b/orders/service.py
@@ -1,79 +1,80 @@
${lines((n) => (n === 48 ? `+${LONG_SIGNATURE}` : ` step_${n} = ${n}`))}
`;

const PAGE = leafPage(
  "Docked note landing",
  `<h1 id="top">Note landing</h1>
<nav id="jumps"><a href="#diff-wrapped-note">Wrapped diff note</a>
<a href="#code-wrapped-note">Wrapped code note</a>
<a href="#bounded-note">Bounded diff note</a></nav>
<lf-diff id="wrapped-diff" overflow="wrap"><script type="text/plain">
${PATCH}</script><lf-diff-note id="diff-wrapped-note" file="orders/service.py" side="new" at="48">Keep the signature in view when landing on this remark.</lf-diff-note></lf-diff>
<lf-code id="wrapped-code"><pre>${lines((n) => (n === 42 ? LONG_SIGNATURE : `step_${n} = ${n}`))}</pre><lf-note id="code-wrapped-note" at="42">Keep the wrapped code line above this note visible on fragment landing.</lf-note></lf-code>
<div id="bounded-region" data-bound="start" style="height: 420px"><lf-diff id="bounded-diff"><script type="text/plain">
${PATCH}</script><lf-diff-note id="bounded-note" file="orders/service.py" side="new" at="48">${"Keep both the signature and this remark inside the viewport. ".repeat(6)}</lf-diff-note></lf-diff></div>
<p id="tail" style="margin-block-start: 60vh">End of document.</p>`,
);

/** Follow the page's link to `noteId`: its line, over `minRows` rows tall, stands clear
 *  of the file's sticky header, and the note's foot in the window. */
async function expectLanding(page: Page, noteId: string, minRows = 0): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator(`a[href="#${noteId}"]`).click();
  await expect(page.locator(`#${noteId}`)).toBeFocused();
  await scrollSettled(page);
  await rendered(page);
  const at = await page.evaluate((id) => {
    const note = document.getElementById(id)!;
    const line = note.closest(
      ".lf-diff-note-outlet, .lf-code-note",
    )!.previousElementSibling!;
    const header = note.closest("lf-diff")?.querySelector("details > summary");
    const { top, height } = line.getBoundingClientRect();
    return {
      header: header ? header.getBoundingClientRect().bottom : null,
      top,
      rows: height / Number.parseFloat(getComputedStyle(line).lineHeight),
      details: line.getAttribute("aria-details"),
      below: note.getBoundingClientRect().bottom - innerHeight,
    };
  }, noteId);
  const what = `${noteId} at ${page.viewportSize()!.width}: ${JSON.stringify(at)}`;
  expect(at.details, what).toBe(noteId);
  expect(at.rows, what).toBeGreaterThan(minRows);
  if (at.header !== null) expect(at.header, what).toBeGreaterThan(0);
  expect(at.top, what).toBeGreaterThanOrEqual(at.header ?? 0);
  expect(at.below, what).toBeLessThanOrEqual(0);
}

test("fragment landing on docked notes keeps annotated line in view", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE, { packages: ["diff"] });
  await openPage(page, served.url);
  await expect(page.locator(":is(lf-diff, lf-code)[data-lf-rendered]")).toHaveCount(3);

  for (const [width, height, minRows] of [
    [1200, 900, 1.5],
    [390, 844, 5],
  ] as const) {
    await resized(page, width, height);
    await expectLanding(page, "diff-wrapped-note", minRows);
    await expectLanding(page, "code-wrapped-note", minRows);
  }

  await resized(page, 1200, 900);
  await expectLanding(page, "bounded-note");
});
