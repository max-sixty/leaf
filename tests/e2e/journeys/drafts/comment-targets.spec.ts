/** Throttled comment-target journeys across a thread's current location and an earlier
 *  draft. */
import type { Page } from "playwright/test";
import type * as DraftsCommentTargets from "../../../in_page/drafts_comment_targets.ts";
import { pressKeys, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { LONG_PAGE, type ServeFixture } from "../../harness/serve.ts";
import { openPage, rendered, resized, scrollSettled } from "../../harness/waits.ts";
import {
  anchoredEvents,
  BOX,
  chooseCommentTarget,
} from "../../browser/drafts/helpers.ts";
import { attachmentBoxes } from "../../browser/drafts/probes.ts";

test.use({ watchShifts: false });

const draftsCommentTargets = inPage<typeof DraftsCommentTargets>(
  "tests/in_page/drafts_comment_targets.js",
);

async function checkCommentFollowsThread(
  page: Page,
  serve: ServeFixture,
  existingReply: string,
  resumeBeforeScroll: boolean,
): Promise<void> {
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
  const thread = page.locator(".lf-margin-preview .lf-page-thread");
  if (existingReply) {
    await pressKeys(page, "t", "c");
    await writeField(thread.locator("leaf-text"), existingReply);
    await page.keyboard.press("Escape");
  }
  const words = "These words belong to my earlier unfinished comment.";
  await chooseCommentTarget(page, "#p3");
  const earlier = page.locator(BOX);
  await expect(earlier).toHaveAttribute("aria-label", /Paragraph 3/);
  await writeField(earlier, words);
  await pressKeys(page, "Home", "ArrowRight");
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
    await pressKeys(page, "g", "i");
  }
  await expect(earlier).toBeFocused();
  await scrollSettled(page);
  await expect(earlier).toBeInViewport();
  await expect(page.locator("#p3")).toBeInViewport();
  await expect(earlier).toHaveJSProperty("value", words);
  await expect(earlier).toHaveJSProperty("selectionStart", 1);
  await expect(earlier).toHaveJSProperty("selectionEnd", 1);

  await pressKeys(page, "Shift+Tab", "Shift+t");
  await expect(thread).toBeFocused();
  await expect(page.locator("#p3")).not.toBeInViewport();
  await expect(earlier).not.toBeInViewport();
  // Comment in the thread opens the thread's own reply draft, and the earlier words
  // stay with Paragraph 3, where Resume writing still leads.
  await page.keyboard.press("c");
  const reply = thread.locator("leaf-text");
  await expect(reply).toBeFocused();
  await expect(reply).toHaveJSProperty("value", existingReply);
  await pressKeys(page, "Escape", "g", "i");
  await expect(earlier).toBeFocused();
  await expect(earlier).toHaveJSProperty("value", words);
  await expect(earlier).toHaveAttribute("aria-label", /Paragraph 3/);
}

test("comment follows a thread's current location instead of an earlier draft (empty-reply-before-scroll)", async ({
  page,
  serve,
}) => {
  await checkCommentFollowsThread(page, serve, "", true);
});

// Slow the browser to expose Resume interrupting the trip under way.
test.describe("throttled comment target navigation", () => {
  test.use({ cpuThrottle: 6 });

  for (const { label, existingReply } of [
    { label: "empty-reply-after-scroll", existingReply: "" },
    {
      label: "existing-reply-after-scroll",
      existingReply: "This thread already holds a reply.",
    },
  ] as const) {
    test(`comment follows a thread's current location instead of an earlier draft (${label})`, async ({
      page,
      serve,
    }) => {
      await checkCommentFollowsThread(page, serve, existingReply, false);
    });
  }
});
