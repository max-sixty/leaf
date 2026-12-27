/** Comment targets and Resume writing across threads, reloads, and editors. */
import type { Locator, Page } from "playwright/test";
import type * as DraftsCommentTargets from "../../../in_page/drafts_comment_targets.ts";
import { writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { HELD_WIDGET, HELD_WIDGET_MODULE } from "../../harness/pages.ts";
import { leafPage, LONG_PAGE } from "../../harness/serve.ts";
import {
  holdRoutes,
  openPage,
  rendered,
  resized,
  scrollSettled,
  sending,
  waitUntilReady,
} from "../../harness/waits.ts";
import {
  anchoredEvents,
  BOX,
  chooseCommentTarget,
  composeWith,
  press,
} from "../../browser/drafts/helpers.ts";

test.use({ watchShifts: false });

const draftsCommentTargets = inPage<typeof DraftsCommentTargets>(
  "tests/in_page/drafts_comment_targets.js",
);

const attachmentBoxes = (field: Locator, passage: string) =>
  field.evaluate((node, selector: string) => {
    const a = node.getBoundingClientRect();
    const b = document.querySelector(selector)!.getBoundingClientRect();
    return [
      { x: a.x, y: a.y },
      { x: b.x, y: b.y },
    ] as const;
  }, passage);

async function leaveCard(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-preview")).toBeHidden();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(true);
}

for (const { label, existingReply, resumeBeforeScroll } of [
  { label: "empty-reply-before-scroll", existingReply: "", resumeBeforeScroll: true },
  { label: "empty-reply-after-scroll", existingReply: "", resumeBeforeScroll: false },
  {
    label: "existing-reply-after-scroll",
    existingReply: "This thread already holds a reply.",
    resumeBeforeScroll: false,
  },
] as const) {
  test(`comment follows a thread's current location instead of an earlier draft (${label})`, async ({
    browserName,
    page,
    serve,
  }) => {
    // A chrome thread is a destination; an earlier draft stays with its own passage.
    // Resume returns its words and caret before Comment answers the current thread, and
    // Comment there opens the thread's own reply draft.
    const served = await serve(LONG_PAGE, {
      events: anchoredEvents([["p41", "Paragraph 41."]]),
    });
    await openPage(page, served.url);
    // A window too narrow for the box beside the column, so it stands under its
    // passage and rides with it through every scroll (comment-placement.js).
    await resized(page, 880, 900);
    const cdp =
      !resumeBeforeScroll && browserName === "chromium"
        ? await page.context().newCDPSession(page)
        : null;
    try {
      if (cdp) {
        // Slow the browser to expose Resume interrupting the trip under way.
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
      }
      const thread = page.locator(".lf-margin-preview .lf-page-thread");
      if (existingReply) {
        await press(page, "t", "c");
        await writeField(thread.locator("leaf-text"), existingReply);
        await page.keyboard.press("Escape");
      }
      const words = "These words belong to my earlier unfinished comment.";
      await chooseCommentTarget(page, "#p3");
      const earlier = page.locator(BOX);
      await expect(earlier).toHaveAttribute("aria-label", /Paragraph 3/);
      await writeField(earlier, words);
      await press(page, "Home", "ArrowRight");
      await rendered(page);
      await expect(page.locator(".lf-anchored-comment-box")).toHaveAttribute(
        "data-lf-placement",
        /^bottom/,
      );
      const [beforeField, beforeTarget] = await attachmentBoxes(earlier, "#p3");
      await page.keyboard.press("Shift+Tab");
      if (resumeBeforeScroll) {
        // Resume runs before the trip's first frame, while both destinations still
        // look readable. The real landing runs, so a Resume that does not cancel it
        // loses them.
        await draftsCommentTargets.call("resumeBeforeLanding", page);
      }
      // The thread walk's first stop is the comment kept at Paragraph 3, so walking back
      // from it wraps to the thread in one trip.
      await page.keyboard.press("Shift+t");
      if (resumeBeforeScroll) {
        await draftsCommentTargets.waitFor("earlyResumeBoxes", page);
        const boxes = (await draftsCommentTargets.call("earlyResumeBoxes", page))!;
        const height = page.viewportSize()!.height;
        expect(
          boxes.every((b) => 0 <= b.top && b.top < b.bottom && b.bottom <= height),
        ).toBe(true);
      } else {
        await expect(thread).toBeFocused();
        await expect(page.locator("#p3")).not.toBeInViewport();
        await expect(earlier).not.toBeInViewport();
      }
      await expect(earlier).toHaveJSProperty("value", words);
      await expect(earlier).toHaveAttribute("aria-label", /Paragraph 3/);
      if (!resumeBeforeScroll) {
        const [afterField, afterTarget] = await attachmentBoxes(earlier, "#p3");
        for (const axis of ["x", "y"] as const) {
          expect(
            Math.abs(
              afterField[axis] -
                beforeField[axis] -
                (afterTarget[axis] - beforeTarget[axis]),
            ),
          ).toBeLessThanOrEqual(2);
        }
        await press(page, "g", "i");
      }
      await expect(earlier).toBeFocused();
      await scrollSettled(page);
      await expect(earlier).toBeInViewport();
      await expect(page.locator("#p3")).toBeInViewport();
      await expect(earlier).toHaveJSProperty("value", words);
      await expect(earlier).toHaveJSProperty("selectionStart", 1);
      await expect(earlier).toHaveJSProperty("selectionEnd", 1);

      await press(page, "Shift+Tab", "Shift+t");
      await expect(thread).toBeFocused();
      await expect(page.locator("#p3")).not.toBeInViewport();
      await expect(earlier).not.toBeInViewport();
      // Comment in the thread opens the thread's own reply draft, and the earlier words
      // stay with Paragraph 3, where Resume writing still leads.
      await page.keyboard.press("c");
      const reply = thread.locator("leaf-text");
      await expect(reply).toBeFocused();
      await expect(reply).toHaveJSProperty("value", existingReply);
      await press(page, "Escape", "g", "i");
      await expect(earlier).toBeFocused();
      await expect(earlier).toHaveJSProperty("value", words);
      await expect(earlier).toHaveAttribute("aria-label", /Paragraph 3/);
    } finally {
      if (cdp) {
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 }).catch(() => {});
        await cdp.detach().catch(() => {});
      }
    }
  });
}

test("resume writing keeps editor identity, caret, and sent conversation", async ({
  page,
  serve,
}) => {
  // Resume follows actual edits across comment, reply and document editors.
  const served = await serve(
    leafPage(
      "Resume writing",
      '<h1>Resume writing</h1><p id="subject">A passage worth discussing.</p>' +
        `<lf-draft id="editable"><pre>Original page text</pre></lf-draft>${HELD_WIDGET}`,
    ),
  );
  await openPage(page, served.url);
  await composeWith(page, "#subject", "My original comment");
  const box = page.locator(BOX);
  await press(page, "Home", "ArrowRight", "ArrowRight");
  const caret = await box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart);
  await page.keyboard.press("Escape");

  await page.locator('#editable [data-lf-draft-action="edit"]').click();
  await expect(page.locator("#editable .lf-draft-edit")).toBeFocused();
  // Focusing an editor is not an edit.
  await page.keyboard.press("Escape");
  await press(page, "g", "i");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "My original comment");
  expect(
    await box.evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
  ).toBe(caret);

  // Native input still owns the letters; gi must never run inside an editor.
  await page.keyboard.type("gi");
  await expect(box).toHaveJSProperty("value", "Mygi original comment");
  await page.keyboard.press("Escape");

  // A user gesture while presentation waits supersedes automatic draft recovery.
  // It must not later steal focus and turn the page shortcut into typed letters.
  await holdRoutes(page, HELD_WIDGET_MODULE, async (held) => {
    await page.reload({ waitUntil: "commit" });
    await held;
    await expect(page.locator("#subject")).toBeVisible();
    await page.keyboard.press("Escape");
  });
  await waitUntilReady(page);
  // The anchored comment box stays shut, so its box is not on the page to hold focus.
  await expect(page.locator("leaf-text:focus")).toHaveCount(0);

  await press(page, "g", "i");
  await expect(box).toBeFocused();
  await expect(box).toHaveJSProperty("value", "Mygi original comment");
  await expect(box).toHaveJSProperty("selectionStart", caret + 2);
  await sending(page, "first comment", () => page.keyboard.press("Enter"));
  await press(page, "Escape", "g", "i");

  const reply = page.locator("leaf-text[name=reply]:focus");
  await expect(reply).toBeVisible();
  await expect(reply).toHaveJSProperty("value", "");
  await writeField(reply, "Continue this thread");
  await press(page, "Home", "ArrowRight", "Escape", "g", "i");
  await expect(reply).toHaveJSProperty("value", "Continue this thread");
  expect(
    await reply.evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
  ).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".lf-margin-preview .lf-page-thread")).toBeFocused();
  // Leaving the reply keeps its card; close that layer before editing beneath it.
  await leaveCard(page);

  await page.locator('#editable [data-lf-draft-action="edit"]').click();
  const edit = page.locator("#editable .lf-draft-edit");
  await writeField(edit, "Rewritten page text");
  await press(page, "Home", "ArrowRight");
  // Escape and a press away both save; Tab leaves the edit open to resume.
  await page.keyboard.press("Tab");
  await expect(edit).not.toBeFocused();
  // The desktop More reference invokes the same semantic command as gi.
  await page.keyboard.press("?");
  await page
    .getByRole("combobox", { name: "Search commands" })
    .fill("Resume writing");
  await page.keyboard.press("Enter");
  await expect(edit).toBeFocused();
  await expect(edit).toHaveJSProperty("value", "Rewritten page text");
  expect(
    await edit.evaluate((el) => (el as HTMLTextAreaElement).selectionStart),
  ).toBe(1);
});
