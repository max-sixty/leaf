/** Design mode: a press comments on what the agent made and does nothing else, words stay
 *  the selection's, Leaf's own surfaces keep working, and the mode stands until ended. */
import type { Page } from "playwright/test";
import { openThreads, PANEL_THREAD, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  goToVersions,
  openPage,
  panelControl,
  panelSettled,
  panelView,
  rendered,
  resized,
  select,
  sending,
  waitUntilReady,
} from "../../harness/waits.ts";
import { lineKey } from "../drafts/helpers.ts";
import { commentOn } from "../margin/helpers.ts";
import { boxOf } from "../widgets/helpers.ts";
import {
  altClick,
  COMMENT_BAR,
  COMMENT_FIELD,
  expectDesignMode,
  legendFor,
  legendIds,
  legendStands,
  modeExit,
  openSource,
  renderAim,
  REPLAYED_PAGE,
} from "./helpers.ts";

test.use({ watchShifts: false });

const DRAFT = `${COMMENT_BAR}-draft`;
const QUOTE = `#${COMMENT_BAR.slice(1)}-quote`;
const PANEL_ICON = ".lf-fp-icon";

const focusInPage = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return Boolean(at) && at !== document.body && !at!.closest(".lf-chrome");
  });

test("Design mode comments on what a press lands on and nothing else", async ({
  page,
  serve,
}) => {
  const served = await openSource(page, serve, REPLAYED_PAGE);
  const option = page.locator("#opt-shim");
  const before = await renderAim.call("pageMarkup", page);
  await page.keyboard.press("l");
  await expectDesignMode(page);

  await page.keyboard.press("?");
  const reference = page.locator(".lf-command-reference");
  await expect(reference).toBeVisible();
  const row = (command: string) =>
    reference.locator(`[role=option][data-lf-command="${command}"]`);
  await expect(row("aim.comment")).toHaveCount(0);
  // A keyless gesture row keeps its keycap.
  await expect(row("design.mode.comment").locator("kbd")).toHaveText("click");
  await page.keyboard.press("Escape");
  await expectDesignMode(page);

  // The legend names every item but a widget's parts, which wear the hairline alone and
  // are named under the pointer.
  await expect(legendFor(page, "t")).toBeVisible();
  expect(new Set(await legendIds(page))).toEqual(
    new Set(
      await page.locator("main [id]").evaluateAll((nodes) => nodes.map(({ id }) => id)),
    ),
  );
  const tagOf = (id: string) => legendFor(page, id).locator(".lf-legend-tag");
  await expect(tagOf("approach")).toHaveText("lf-options · approach");
  await expect(tagOf("t")).toHaveText("heading · t");
  await expect(tagOf("opt-shim")).toHaveCount(0);
  await page.waitForFunction(legendStands);

  await option.hover();
  await expect(page.locator(".lf-inspect")).toHaveText("lf-option · opt-shim");
  await expect(page.locator("[data-lf-aimed]")).toHaveId("opt-shim");
  await altClick(option);
  await expect(page.locator(DRAFT)).toBeVisible();
  await expect(page.locator(QUOTE)).toHaveText("design · lf-option · opt-shim");
  await expect(page.locator("#approach lf-option[selected]")).toHaveCount(0);
  expect(await renderAim.call("pageMarkup", page)).toBe(before);
  expect(await focusInPage(page)).toBe(false);

  const input = page.locator(`${DRAFT} leaf-text`);
  await input.click();
  await expect(input).toBeFocused();
  await writeField(input, "the ring reads too heavy");
  await sending(page, "the design comment", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  const events = await served.readEvents();
  expect(
    events.flatMap((e) => (e["kind"] === "comment" ? [[e["about"], e["anchor"]]] : [])),
  ).toEqual([["design", { element: "opt-shim" }]]);
  expect(events.filter((e) => e["kind"] === "action")).toEqual([]);
  // The margin card stays retired while the mode stands, so the send lands on the thread
  // in the panel, which names the target as the box did.
  const thread = page.locator(PANEL_THREAD);
  await expect(thread).toBeVisible();
  await expect(page.locator(".lf-quote-label")).toContainText(
    "design · lf-option · opt-shim",
  );
  await expect(page.locator(".lf-margin-preview")).toBeHidden();

  // The thread closes first, and the mode comes off last.
  await page.locator(".lf-fp-close").click();
  await expect(thread).toHaveCount(0);
  await page.locator("body").focus();
  await expect(page.locator("body")).toBeFocused();
  await expectDesignMode(page);
  await page.keyboard.press("Escape");
  await expectDesignMode(page, false);
  await expect(page.locator(".lf-inspect")).toBeHidden();
});

test("Design mode leaves the chrome working", async ({ page, serve }) => {
  const served = await serve(LONG_PAGE, { comments: 1 });
  await openPage(page, served.url);
  await resized(page, 1280, 800);
  const comments = async () =>
    (await served.readEvents()).filter((e) => e["kind"] === "comment").length;
  const seeded = await comments();
  await page.keyboard.press("l");
  await expectDesignMode(page);
  // The control: the same press on the page is a design comment.
  const draft = page.locator(DRAFT);
  await page.locator("#t").click();
  await expect(draft).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(draft).toBeHidden();

  const inspect = page.locator(".lf-inspect");
  await modeExit(page).hover();
  await expect(inspect).toBeHidden();
  // Versions opens over the mode without leaving it.
  await (await goToVersions(page)).hover();
  await expect(inspect).toBeHidden();
  await expect(draft).toBeHidden();
  await expectDesignMode(page);
  const icon = page.locator(PANEL_ICON);
  await icon.click();
  await panelSettled(page, false);
  await expectDesignMode(page);
  expect(await comments()).toBe(seeded);

  // Threads, by the icon, exits it.
  await icon.click();
  await panelSettled(page, true, "threads");
  await expectDesignMode(page, false);
  await icon.click();
  await panelSettled(page, false);

  await page.keyboard.press("l");
  await expectDesignMode(page);
  await modeExit(page).click();
  await expectDesignMode(page, false);
  await openThreads(page);
  await expect(page.locator(panelView("threads"))).toBeVisible();
});

test("a reaction pressed in Design mode goes to what the comment box is on", async ({
  page,
  serve,
}) => {
  const served = await openSource(page, serve, REPLAYED_PAGE);
  await page.keyboard.press("l");
  await expectDesignMode(page);
  await page.locator("#t").click();
  await expect(page.locator(DRAFT)).toBeVisible();
  await page.getByRole("button", { name: "Other responses" }).click();
  const reaction = page.locator(".lf-react-palette button").first();
  await reaction.hover();
  await expect(page.locator(".lf-inspect")).toBeHidden();
  await sending(page, "the reaction", () => reaction.click());
  expect((await served.readEvents()).at(-1)).toMatchObject({
    kind: "comment",
    anchor: { element: "t" },
    emoji: expect.any(String),
    about: "design",
  });
  await expectDesignMode(page);
});

test("Design mode from the menu names what a still pointer is over", async ({
  page,
  serve,
}) => {
  // A picture taller than the window, so wherever the panel's menu stood, the page under
  // it is the picture. The panel's card is still closing over the point as the legend
  // first reads the aim.
  await openSource(
    page,
    serve,
    leafPage(
      "Tall figure",
      '<h1 id="t">Tall figure</h1><figure id="fig" style="margin: 0">' +
        '<svg viewBox="0 0 10 10" preserveAspectRatio="none" role="img"' +
        ' aria-label="sample" style="display: block; inline-size: 100%; block-size: 150vh">' +
        '<rect width="10" height="10" fill="none" stroke="currentColor"></rect></svg>' +
        "</figure>",
    ),
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await resized(page, 1280, 800);
  const row = await boxOf(
    await panelControl(page, "command:design.mode.enter", "annotate"),
  );
  const [x, y] = [row.x + row.width / 2, row.y + row.height / 2];
  await page.mouse.click(x, y);
  await expectDesignMode(page);
  await expect(page.locator(".lf-inspect")).toHaveText(/fig/);
  expect(
    await page.evaluate(
      ([left, top]) =>
        document.elementFromPoint(left, top)?.closest("[data-lf-aimed]")?.id,
      [x, y] as const,
    ),
  ).toBe("fig");
});

test("Design mode leaves Leaf's surfaces working inside a widget", async ({
  page,
  serve,
}) => {
  // A diff seats a thread beside its line, in its own shadow tree, so a press there is
  // read where it lands rather than at the host it is retargeted to.
  const served = await serve(
    leafPage(
      "diff in design mode",
      '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch"></lf-diff>',
    ),
  );
  await served.setData(
    "review-patch",
    `diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-return "old"
+return "new"
`,
  );
  const root = served.appendEvent({
    kind: "comment",
    author: "user",
    revision: 1,
    text: "Keep this check beside the changed line.",
    anchor: {
      element: "patch",
      datum: lineKey("app.py", "new", 'return "new"'),
      source: "review-patch",
    },
  });
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  const reply = page.locator(
    `lf-diff .lf-page-thread[data-lf-thread="${root.id}"] leaf-text`,
  );
  await expect(reply).toBeVisible();
  await page.keyboard.press("l");
  await expectDesignMode(page);

  // The control: a press on the diff's own file control is the mode's.
  await page.locator("#patch .lf-diff-file-comment").click();
  await expect(page.locator(QUOTE)).toHaveText(/^design · /);
  await page.keyboard.press("Escape");
  await expect(page.locator(DRAFT)).toBeHidden();

  await reply.click();
  await expect(reply).toBeFocused();
  await expect(page.locator(DRAFT)).toBeHidden();
  await writeField(reply, "Covered now.");
  await sending(page, "the reply from the seated thread", () =>
    page.keyboard.press("ControlOrMeta+Enter"),
  );
  expect((await served.readEvents()).at(-1)).toMatchObject({
    kind: "reply",
    parent: root.id,
    text: "Covered now.",
  });
});

test("Design mode settles on a page with marked elements", async ({ page, serve }) => {
  // A legend that heard Leaf's own marks as the page moving would repaint without end.
  const served = await serve(
    leafPage(
      "marked elements",
      '<h1 id="t">Review</h1><p id="reacted">Reacted to.</p>' +
        '<p id="commented">Commented on.</p>',
    ),
    {
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          anchor: { element: "reacted" },
          emoji: "👍",
        },
        commentOn("commented", "Why?"),
      ],
    },
  );
  await openPage(page, served.url);
  await expect(
    page.locator('[data-lf-margin-for="reacted"], [data-lf-margin-for="commented"]'),
  ).toHaveCount(2);
  await page.keyboard.press("l");
  await expect(legendFor(page, "reacted")).toBeVisible();
  await rendered(page);
});

test("Design mode leaves prose to the selection", async ({ page, serve }) => {
  await openSource(page, serve, REPLAYED_PAGE);
  await page.keyboard.press("l");
  const heading = page.locator("#t");
  const { x, y, width, height } = await boxOf(heading);
  const middle = y + height / 2;
  await select(page, [x + 2, middle], [x + width - 2, middle]);
  const field = page.locator(COMMENT_FIELD);
  await expect(field).toBeVisible();
  await field.click();
  await page.keyboard.press("Enter");
  await expect(page.locator(DRAFT)).toBeVisible();
  await expect(page.locator(QUOTE)).toHaveText("design · heading · t · “Rollout”");
  // Escape keeps the draft and leaves the mode standing. A plain click on prose comments
  // on its block.
  await page.keyboard.press("Escape");
  await expect(page.locator(DRAFT)).toBeHidden();
  await expectDesignMode(page);
  await heading.click({ position: { x: 4, y: 4 } });
  await expect(page.locator(DRAFT)).toBeVisible();
  await expect(page.locator(QUOTE)).toHaveText("design · heading · t");
});

test("Design mode survives a reload until it is ended", async ({ page, serve }) => {
  await openSource(page, serve, REPLAYED_PAGE);
  await page.keyboard.press("l");
  await expectDesignMode(page);
  await page.reload();
  await waitUntilReady(page);
  await expectDesignMode(page);
  await expect(legendFor(page, "approach")).toBeVisible();
  await page.keyboard.press("Escape");
  await expectDesignMode(page, false);
  await page.reload();
  await waitUntilReady(page);
  await expectDesignMode(page, false);
});
