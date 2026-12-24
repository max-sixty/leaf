/** Reactions: one-press emoji on a passage, an item, or a reply, including
 *  multi-tab live SSE sync in one watched browser context.
 *
 *  Migrated from `tests/journeys/test_render_reactions.py`. */
import type { Locator, Page } from "playwright/test";
import type * as Focus from "../../in_page/focus.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, select, sending, told } from "../harness/waits.ts";

// Mirrors `pytestmark = pytest.mark.shifts_unsurveyed` in `test_render_reactions.py`.
test.use({ watchShifts: false });

const focus = inPage<typeof Focus>("tests/in_page/focus.js");

const TARGETS_PAGE = leafPage(
  "targets",
  `
<h1 id="t">Targets</h1>
<p id="prose">A paragraph with enough words in it to select by dragging across, which
is what raises the button the key then presses.</p>
<figure id="fig"><svg viewBox="0 0 240 60" width="240" height="60" role="img"
aria-label="sample"><rect x="2" y="2" width="236" height="56" fill="none"
stroke="currentColor"></rect></svg><figcaption>A sample.</figcaption></figure>
`,
);

const PANEL_PAGE = leafPage(
  "panel",
  `
<h1 id="t">Shipping offline editing</h1>
<p id="lede">The lede, which is the first thing anybody reads on the way in.</p>
<section id="s-how">
  <h2 id="h-how">How it works</h2>
  <p id="how-store">A queue holds every edit until the connection comes back.</p>
  <p id="how-cap">The store is capped at forty megabytes a workspace.</p>
  <lf-diff id="how-patch"><pre>
diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -1,2 +1,3 @@
 def ceiling(limit, approvals):
-    return limit
+    # the ceiling doubles per approval
+    return "over" if approvals > 12 else limit
</pre></lf-diff>
</section>
<section id="s-merge">
  <h2 id="h-merge">The merge rule</h2>
  <p id="merge-both">Two people editing one document offline is the case to answer.</p>
  ${Array.from(
    { length: 20 },
    (_, i) => `<p id='m${i}'>Filler ${i}. ${"Words. ".repeat(24)}</p>`,
  ).join("\n")}
</section>
`,
);

async function hintCode(page: Page, selector: string, hints: number): Promise<string> {
  await page.keyboard.press("s");
  await expect(page.locator(".lf-select-mode-hint")).toHaveCount(hints);
  return page.evaluate((sel: string) => {
    const target = document.querySelector(sel)?.getBoundingClientRect();
    if (!target) throw new Error(`missing target ${sel}`);
    const nearest = [...document.querySelectorAll<HTMLElement>(".lf-select-mode-hint")]
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return (
          Math.hypot(ar.left - target.left, ar.top - target.top) -
          Math.hypot(br.left - target.left, br.top - target.top)
        );
      })[0];
    const code = nearest?.dataset["lfHintCode"];
    if (!code) throw new Error("missing nearest hint code");
    return code;
  }, selector);
}

async function readPainted(
  page: Page,
  expectedThreads: readonly string[],
): Promise<{
  readonly washed: string;
  readonly threads: string[];
  readonly projected: number;
}> {
  await expect(
    page.locator('.lf-margin-cluster .lf-margin-marker[data-lf-kinds~="comment"]'),
  ).toHaveCount(expectedThreads.length);
  const shown = await page.evaluate(() => {
    const mark = CSS.highlights.get("lf-mark");
    const washed = mark
      ? [...mark].map((range) => range.toString().replace(/\s/g, "")).join("")
      : "";
    const threads = [
      ...document.querySelectorAll<HTMLElement>(
        '.lf-margin-cluster .lf-margin-marker[data-lf-kinds~="comment"]',
      ),
    ].map(
      (marker) =>
        marker.closest<HTMLElement>("[data-lf-margin-for]")?.dataset["lfMarginFor"] ??
        "",
    );
    const projected = document.querySelectorAll("[data-lf-mark]").length;
    return { washed, threads, projected };
  });
  expect(shown.threads).toEqual(expectedThreads);
  return shown;
}

async function selectParagraph(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`missing bounding box for ${selector}`);
  await select(
    page,
    [box.x + 4, box.y + 6],
    [box.x + box.width - 8, box.y + box.height - 6],
    16,
  );
}

test("a target hint opens comment and a reaction leaves only its thread marker", async ({
  page,
  serve,
}) => {
  const served = await serve(TARGETS_PAGE);
  await openPage(page, served.url);

  await page.keyboard.type(await hintCode(page, "#prose", 3));
  const bar = page.locator(".lf-anchored-comment-box");
  await expect(bar).toBeVisible();
  await expect(page.locator(".lf-anchored-comment-box-draft")).toBeVisible();
  await expect(bar.locator(".lf-response-control")).toBeFocused();

  await page.keyboard.press("Tab");
  const reaction = bar.locator('.lf-react[data-lf-emoji="🎯"]');
  await reaction.focus();
  await expect(reaction).toBeFocused();
  await sending(page, "the 🎯 reaction", () => page.keyboard.press("Space"));

  const sent = (await served.readEvents()).at(-1);
  expect(sent?.["emoji"]).toBe("🎯");
  expect(sent?.["anchor"]).toEqual({ element: "prose" });

  const shown = await readPainted(page, ["prose"]);
  expect(shown.washed).toBe("");
  const prose = page.locator("#prose");
  await expect(prose).toBeFocused();
  await expect(prose).toHaveAttribute("data-lf-mark", /\bfocus\b/);
  const ring = await prose.evaluate((box) => {
    const s = getComputedStyle(box);
    if (s.outlineStyle === "none") return null;
    return {
      style: s.outlineStyle,
      width: Number.parseFloat(s.outlineWidth) || 0,
      brackets: s.clipPath !== "none",
    };
  });
  expect(ring).toEqual({ style: "solid", width: 2, brackets: false });
  expect(shown.projected).toBe(1);

  await focus.call("releaseFocus", page);
  await expect(page.locator("[data-lf-mark]")).toHaveCount(0);
  expect((await readPainted(page, ["prose"])).washed).toBe("");
});

test("an open picker shows a reaction another tab puts on", async ({
  context,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const here = await openPage(page, served.url);
  const there = await openPage(await context.newPage(), served.url);

  const thumbs: Locator[] = [];
  for (const tab of [here, there]) {
    await selectParagraph(tab, "#how-store");
    const bar = tab.locator(".lf-anchored-comment-box");
    await expect(bar).toBeVisible();
    await focus.call("releaseFocus", tab);
    await tab.keyboard.press("e");
    const thumb = bar.locator('.lf-react[data-lf-emoji="👍"]');
    await expect(thumb).toHaveAttribute("aria-pressed", "false");
    thumbs.push(thumb);
  }

  await sending(there, "the other tab's reaction", () => thumbs[1]!.click());
  const sent = (await served.readEvents()).at(-1);
  expect(sent?.kind).toBe("comment");
  expect(sent?.["emoji"]).toBe("👍");

  await told(here);
  await expect(thumbs[0]!).toHaveAttribute("aria-pressed", "true");
});
